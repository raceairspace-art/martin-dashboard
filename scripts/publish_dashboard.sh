#!/usr/bin/env bash
# publish_dashboard.sh - one-command Martin Dashboard publish (added 2026-12-24, usage-reduction plan).
#
# Usage:
#   scripts/publish_dashboard.sh [--only <sections>] [--message "<msg>"] [--dry-run] [--no-pull]
#
#   --only      comma-separated sections allowed to change in data/ (default: all)
#               weather, golf, vehicles, calendar, photos, youtube, all
#   --message   commit message (default: "Dashboard publish (<sections>) <date time> PT").
#               Leading '#' characters are stripped from every line.
#   --dry-run   pull, build, selective restore, YouTube guard, sanity checks, diff summary; then put the
#               working tree back exactly as it was. Nothing is committed or pushed.
#   --no-pull   skip "git pull --ff-only origin main".
#
# Section -> data/ paths (dist/ mirrors the same relative paths):
#   weather   data/weather/
#   golf      data/marketplace/golf-companions.json, data/marketplace/golf-companions-runs.json,
#             data/marketplace/photos/golf/
#   vehicles  data/marketplace/vehicle-flips.json, data/marketplace/photos/vehicles/
#   calendar  data/calendar/
#   photos    data/photos/
#   youtube   data/youtube/
# Every other data/ path (black-friday, systems-training, dashboard_feed.json, golf-irons, favorites, ...)
# belongs to no --only section, so it is restored from HEAD unless --only is "all".
#
# Output lines: MAIN_SHA=..., GH_PAGES_SHA=..., BUILD_ID=..., CHANGED_FILES=..., or
# "NO_CHANGES: nothing to publish". Remote URLs are never printed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
GH_PAGES_DIR="/tmp/martin-gh-pages"
AUTHOR_NAME="MakeItRealMartin"
AUTHOR_EMAIL="martin-dashboard@users.noreply.github.com"
SECTIONS=(weather golf vehicles calendar photos youtube)

ONLY="all"; MESSAGE=""; DRY_RUN=0; NO_PULL=0
die() { echo "ERROR: $*" >&2; exit 1; }
usage() { sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --only) [[ $# -ge 2 ]] || die "--only needs a value"; ONLY="$2"; shift 2 ;;
    --only=*) ONLY="${1#--only=}"; shift ;;
    --message) [[ $# -ge 2 ]] || die "--message needs a value"; MESSAGE="$2"; shift 2 ;;
    --message=*) MESSAGE="${1#--message=}"; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --no-pull) NO_PULL=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

# ---- parse --only
ONLY="$(echo "$ONLY" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
[[ -n "$ONLY" ]] || die "--only is empty"
declare -A ALLOW=()
ALL=0
IFS=',' read -r -a parts <<< "$ONLY"
for p in "${parts[@]}"; do
  [[ -n "$p" ]] || continue
  if [[ "$p" == "all" ]]; then ALL=1; continue; fi
  ok=0; for s in "${SECTIONS[@]}"; do [[ "$p" == "$s" ]] && ok=1; done
  [[ $ok == 1 ]] || die "unknown section '$p' (valid: weather, golf, vehicles, calendar, photos, youtube, all)"
  ALLOW[$p]=1
done
if [[ $ALL == 0 && ${#ALLOW[@]} == 0 ]]; then die "--only listed no sections"; fi
if [[ $ALL == 1 ]]; then ONLY_LABEL="all"; else ONLY_LABEL="$(IFS=,; echo "${!ALLOW[@]}" | tr ' ' '\n' | sort | paste -sd,)"; fi
allowed() { [[ $ALL == 1 || -n "${ALLOW[$1]:-}" ]]; }

# ---- preconditions: branch main, clean tree (so dry-run / restore can never lose someone else's work)
branch="$(git rev-parse --abbrev-ref HEAD)"
[[ "$branch" == "main" ]] || die "not on main (on '$branch')"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "ERROR: working tree is not clean; commit, stash, or reset these first:" >&2
  git status --short | head -40 >&2
  exit 1
fi

# ---- dry-run bookkeeping: remember ignored files so they can be removed afterwards
IGNORED_BEFORE=""
if [[ $DRY_RUN == 1 ]]; then
  IGNORED_BEFORE="$(git ls-files --others --ignored --exclude-standard | sort)"
fi

restore_dry_run() {
  [[ $DRY_RUN == 1 ]] || return 0
  git reset -q --hard HEAD
  git clean -fdq
  # remove ignored files the build created (e.g. __pycache__), never pre-existing ones
  comm -13 <(echo "$IGNORED_BEFORE") <(git ls-files --others --ignored --exclude-standard | sort) \
    | while IFS= read -r f; do [[ -n "$f" ]] && rm -rf -- "$f"; done
  echo "==> Dry run: working tree restored to HEAD ($(git status --porcelain | wc -l) pending change(s))"
}
trap 'rc=$?; if [[ $DRY_RUN == 1 && $rc -ne 0 ]]; then restore_dry_run || true; fi' EXIT

# ---- pull
if [[ $NO_PULL == 0 ]]; then
  echo "==> git pull --ff-only origin main"
  if ! out="$(git pull --ff-only origin main 2>&1)"; then
    echo "$out" | sed -E 's#(https?://|git@)[^ ]+#<remote>#g' >&2
    die "git pull failed"
  fi
  echo "$out" | grep -v -E 'https?://|git@' | sed 's/^/    /' || true
fi
echo "==> HEAD $(git rev-parse --short HEAD); --only $ONLY_LABEL$([[ $DRY_RUN == 1 ]] && echo ' (dry run)')"

# ---- build
unset GOLF_IRONS_INGEST GUITARS_INGEST || true
BUILD_LOG="$(mktemp)"
echo "==> scripts/build_dist.sh"
if ! scripts/build_dist.sh > "$BUILD_LOG" 2>&1; then
  tail -30 "$BUILD_LOG" >&2
  die "build_dist.sh failed"
fi
grep -E "^==> (Weather|Golf companions|Vehicle flips|Photos|YouTube|Build|Calendar|Marketplace status)|WARNING|golf-companions:|check " "$BUILD_LOG" | cut -c1-220 | sed 's/^/    /' || true
rm -f "$BUILD_LOG"
[[ -f dist/index.html ]] || die "dist/index.html missing after build"

# ---- selective restore helpers
# Restore one data/ path from HEAD (tracked files back to HEAD, untracked files removed), then mirror to dist/.
restore_path() {
  local p="$1" tracked
  tracked="$(git ls-tree -r --name-only HEAD -- "$p")"
  if [[ -n "$tracked" ]]; then
    git checkout -q HEAD -- "$p"
  fi
  # untracked files added under this path (or the path itself if untracked)
  git ls-files --others --exclude-standard -- "$p" | while IFS= read -r f; do [[ -n "$f" ]] && rm -f -- "$f"; done
  mirror_to_dist "$p"
}
# Make dist/<path> match data/<path> for files that dist publishes (dist only carries files that exist in HEAD's dist
# or that the build wrote; runs files such as golf-companions-runs.json are not published).
mirror_to_dist() {
  local p="$1"
  if [[ -d "$p" ]]; then
    # files under the dir: copy each data file that is published in dist (present in HEAD dist or currently in dist)
    local published_dir="dist/$p"
    [[ -d "$published_dir" || -n "$(git ls-tree -r --name-only HEAD -- "$published_dir")" ]] || return 0
    # remove dist files under this dir that no longer exist in data/
    if [[ -d "$published_dir" ]]; then
      ( cd "$published_dir" && find . -type f ) | while IFS= read -r rel; do
        rel="${rel#./}"
        [[ -f "$p/$rel" ]] || rm -f -- "$published_dir/$rel"
      done
    fi
    ( cd "$p" && find . -type f ) | while IFS= read -r rel; do
      rel="${rel#./}"
      if [[ -f "$published_dir/$rel" ]] || git cat-file -e "HEAD:$published_dir/$rel" 2>/dev/null; then
        mkdir -p "$(dirname "$published_dir/$rel")"
        cp -p -- "$p/$rel" "$published_dir/$rel"
      fi
    done
    find "$published_dir" -mindepth 1 -type d -empty -delete 2>/dev/null || true
  else
    local d="dist/$p"
    # dist/data/dashboard_feed.json is a filtered projection (marketplace items dropped while paused),
    # so never copy data/dashboard_feed.json over it; restore the published copy from HEAD instead.
    if [[ "$d" == "dist/data/dashboard_feed.json" ]]; then
      if git cat-file -e "HEAD:$d" 2>/dev/null; then git checkout -q HEAD -- "$d"; fi
      return 0
    fi
    if [[ -f "$p" ]]; then
      if [[ -f "$d" ]] || git cat-file -e "HEAD:$d" 2>/dev/null; then mkdir -p "$(dirname "$d")"; cp -p -- "$p" "$d"; fi
    else
      [[ -f "$d" ]] && rm -f -- "$d"
    fi
  fi
  return 0
}

section_paths() {
  case "$1" in
    weather)  echo "data/weather" ;;
    golf)     printf '%s\n' data/marketplace/golf-companions.json data/marketplace/golf-companions-runs.json data/marketplace/photos/golf ;;
    vehicles) printf '%s\n' data/marketplace/vehicle-flips.json data/marketplace/photos/vehicles ;;
    calendar) echo "data/calendar" ;;
    photos)   echo "data/photos" ;;
    youtube)  echo "data/youtube" ;;
  esac
}

if [[ $ALL == 0 ]]; then
  echo "==> Selective restore (sections not in --only $ONLY_LABEL)"
  declare -A OWNED=()
  for s in "${SECTIONS[@]}"; do
    while IFS= read -r p; do OWNED[$p]="$s"; done < <(section_paths "$s")
  done
  for s in "${SECTIONS[@]}"; do
    if ! allowed "$s"; then
      while IFS= read -r p; do
        before="$(git status --porcelain -- "$p" "dist/$p" | wc -l)"
        restore_path "$p"
        echo "    restored $s: $p$([[ $before -gt 0 ]] && echo " (build had changed it)" || true)"
      done < <(section_paths "$s")
    fi
  done
  # data/ paths owned by no section: restore unless --only all
  while IFS= read -r p; do
    [[ -n "$p" ]] || continue
    skip=0
    for o in "${!OWNED[@]}"; do
      [[ "$p" == "$o" || "$p" == "$o"/* || "$o" == "$p"/* ]] && skip=1
    done
    if [[ $skip == 0 ]]; then
      before="$(git status --porcelain -- "$p" "dist/$p" | wc -l)"
      restore_path "$p"
      [[ $before -gt 0 ]] && echo "    restored unsectioned: $p (build had changed it)" || true
    fi
  done < <( { git ls-tree --name-only HEAD -- data/; git ls-files --others --exclude-standard -- data/ | awk -F/ '{print $1"/"$2}'; } | sort -u \
            | while IFS= read -r top; do
                # expand marketplace one level so golf/vehicles ownership is respected
                if [[ "$top" == "data/marketplace" ]]; then git ls-tree --name-only HEAD -- data/marketplace/; git ls-files --others --exclude-standard -- data/marketplace/ | awk -F/ '{print $1"/"$2"/"$3}' | sort -u
                else echo "$top"; fi
              done | sort -u)
  # marketplace/photos itself: anything under photos/ other than golf and vehicles
  while IFS= read -r p; do
    [[ -n "$p" && "$p" != "data/marketplace/photos/golf" && "$p" != "data/marketplace/photos/vehicles" ]] || continue
    restore_path "$p"
  done < <(git ls-tree --name-only HEAD -- data/marketplace/photos/; git ls-files --others --exclude-standard -- data/marketplace/photos/ | awk -F/ '{print $1"/"$2"/"$3"/"$4}' | sort -u)
fi

# ---- YouTube regression guard (runs unless youtube was excluded, in which case it is already restored)
if allowed youtube; then
  guard="$(python3 - <<'PY'
import json, subprocess
from pathlib import Path
try:
    head = json.loads(subprocess.check_output(["git", "show", "HEAD:data/youtube/videos.json"], stderr=subprocess.DEVNULL))
except Exception:
    print("SKIP no HEAD youtube data"); raise SystemExit
p = Path("data/youtube/videos.json")
try:
    new = json.loads(p.read_text())
except Exception as e:
    print(f"RESTORE unreadable fresh videos.json ({e.__class__.__name__})"); raise SystemExit
reasons = []
failed = new.get("failed_channels") or []
if failed:
    reasons.append("failed channels: " + ", ".join(map(str, failed)))
hc = {c.get("name") or c.get("id"): c for c in head.get("channels", []) if isinstance(c, dict)}
nc = {c.get("name") or c.get("id"): c for c in new.get("channels", []) if isinstance(c, dict)}
for name, h in hc.items():
    hp = h.get("latest_published") or ""
    n = nc.get(name)
    if n is None:
        if hp: reasons.append(f"{name}: channel missing from fresh data (HEAD newest {hp[:10]})")
        continue
    np_ = n.get("latest_published") or ""
    if hp and np_ < hp:
        reasons.append(f"{name}: newest {np_[:10] or 'none'} < HEAD {hp[:10]}")
    elif h.get("feed_ok") and not n.get("feed_ok", True):
        reasons.append(f"{name}: feed not ok in fresh data")
if reasons:
    print("RESTORE " + " | ".join(reasons))
else:
    changed = subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "data/youtube/videos.json"]).returncode != 0
    print("OK " + ("fresh YouTube data differs from HEAD, no regressions" if changed else "fresh YouTube data identical to HEAD"))
PY
)"
  case "$guard" in
    RESTORE*)
      git checkout -q HEAD -- data/youtube/videos.json
      [[ -f dist/data/youtube/videos.json || -n "$(git ls-tree HEAD -- dist/data/youtube/videos.json)" ]] && git checkout -q HEAD -- dist/data/youtube/videos.json
      echo "==> YouTube guard: regression/failure detected, restored videos.json from HEAD: ${guard#RESTORE }" ;;
    *) echo "==> YouTube guard: ${guard#* }" ;;
  esac
else
  echo "==> YouTube guard: skipped (youtube not in --only, already restored from HEAD)"
fi

# ---- re-stamp build id in dist/index.html (data in dist may have changed after the build stamped it)
python3 - <<'PY'
import hashlib, re
from pathlib import Path
dist = Path("dist"); idx = dist / "index.html"
h = hashlib.sha256()
for p in sorted(x for x in dist.rglob("*") if x.is_file() and x != idx):
    h.update(str(p.relative_to(dist)).encode()); h.update(hashlib.md5(p.read_bytes()).digest())
build = h.hexdigest()[:12]
s = idx.read_text()
s = s.replace("<\\/script>", "</script>")
m = re.search(r'name="martin-build" content="([0-9a-f]+)"', s)
if m and m.group(1) != build:
    s = s.replace(m.group(1), build)
idx.write_text(s)
PY

# ---- sanity checks on dist/index.html
meta_n=$(grep -o 'name="martin-build"' dist/index.html | wc -l || true)
mb_n=$(grep -o 'window\.MARTIN_BUILD' dist/index.html | wc -l || true)
esc_n=$({ grep -o '<\\/script>' dist/index.html || true; } | wc -l)
BUILD_ID="$(grep -o 'name="martin-build" content="[0-9a-f]*"' dist/index.html | head -1 | sed 's/.*content="//; s/"$//')"
mb_id="$(grep -o 'window\.MARTIN_BUILD *= *"[0-9a-f]*"' dist/index.html | head -1 | sed 's/.*"\([0-9a-f]*\)"/\1/')"
[[ $meta_n == 1 ]] || die "dist/index.html has $meta_n martin-build meta tags (expected 1)"
[[ $mb_n == 1 ]] || die "dist/index.html has $mb_n window.MARTIN_BUILD assignments (expected 1)"
[[ $esc_n == 0 ]] || die "dist/index.html has $esc_n escaped <\\/script> tags"
[[ -n "$BUILD_ID" && "$BUILD_ID" == "$mb_id" ]] || die "build id mismatch: meta '$BUILD_ID' vs MARTIN_BUILD '$mb_id'"
echo "==> dist/index.html sanity OK: build id $BUILD_ID"

# ---- diff summary
git add -A -- data dist app modules scripts config 2>/dev/null || git add -A
echo "==> Diff vs HEAD:"
git diff --cached --stat HEAD | sed 's/^/    /' | tail -25
CHANGED_FILES="$(git diff --cached --name-only HEAD | wc -l | tr -d ' ')"

# ---- change detection: data/ always; app/, modules/, scripts/, config/ only count with --only all
if [[ $ALL == 1 ]]; then
  relevant="$(git diff --cached --name-only HEAD | grep -E '^(data|dist|app|modules|scripts|config)/' || true)"
else
  relevant="$(git diff --cached --name-only HEAD | grep -E '^(data|dist/data)/' || true)"
  other="$(git diff --cached --name-only HEAD | grep -v -E '^(data|dist/data|dist/index.html)/?' || true)"
  [[ -n "$other" ]] && { echo "    note: non-data changes ignored because --only is not all:"; echo "$other" | sed 's/^/      /'; }
fi
if [[ -z "$relevant" ]]; then
  git reset -q HEAD
  echo "NO_CHANGES: nothing to publish"
  if [[ $DRY_RUN == 1 ]]; then restore_dry_run; fi
  exit 0
fi

if [[ $DRY_RUN == 1 ]]; then
  git reset -q HEAD
  echo "DRY_RUN: would publish $CHANGED_FILES changed file(s), build id $BUILD_ID"
  restore_dry_run
  exit 0
fi

# ---- commit message
if [[ -z "$MESSAGE" ]]; then
  MESSAGE="Dashboard publish ($ONLY_LABEL) $(TZ=America/Los_Angeles date '+%Y-%m-%d %H:%M') PT"
fi
MESSAGE="$(printf '%s\n' "$MESSAGE" | sed -E 's/^[[:space:]]*#+[[:space:]]*//')"
git -c user.name="$AUTHOR_NAME" -c user.email="$AUTHOR_EMAIL" commit -q -m "$MESSAGE"
if ! out="$(git push origin main 2>&1)"; then
  echo "$out" | sed -E 's#(https?://|git@)[^ ]+#<remote>#g' >&2
  die "git push origin main failed (commit is local only)"
fi
MAIN_SHA="$(git rev-parse HEAD)"

# ---- gh-pages
if ! git -C "$GH_PAGES_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "==> Recreating gh-pages worktree at $GH_PAGES_DIR"
  git worktree prune
  rm -rf "$GH_PAGES_DIR"
  git fetch -q origin gh-pages
  git worktree add -q "$GH_PAGES_DIR" gh-pages 2>/dev/null || git worktree add -q -b gh-pages "$GH_PAGES_DIR" origin/gh-pages
fi
(
  cd "$GH_PAGES_DIR"
  [[ "$(git rev-parse --abbrev-ref HEAD)" == "gh-pages" ]] || die "gh-pages worktree is not on gh-pages"
  git checkout -q -- . 2>/dev/null || true
  git clean -fdq
  if ! out="$(git pull --ff-only origin gh-pages 2>&1)"; then
    echo "$out" | sed -E 's#(https?://|git@)[^ ]+#<remote>#g' >&2
    die "git pull --ff-only origin gh-pages failed"
  fi
  find . -mindepth 1 -maxdepth 1 ! -name .git ! -name .nojekyll -exec rm -rf {} +
  cp -a "$ROOT/dist/." .
  git add -A
  if git diff --cached --quiet; then
    echo "==> gh-pages already matches dist; no gh-pages commit"
  else
    git -c user.name="$AUTHOR_NAME" -c user.email="$AUTHOR_EMAIL" commit -q -m "Publish: $(printf '%s' "$MESSAGE" | head -1)"
    if ! out="$(git push origin gh-pages 2>&1)"; then
      echo "$out" | sed -E 's#(https?://|git@)[^ ]+#<remote>#g' >&2
      die "git push origin gh-pages failed"
    fi
  fi
)
GH_PAGES_SHA="$(git -C "$GH_PAGES_DIR" rev-parse HEAD)"

echo "MAIN_SHA=$MAIN_SHA"
echo "GH_PAGES_SHA=$GH_PAGES_SHA"
echo "BUILD_ID=$BUILD_ID"
echo "CHANGED_FILES=$CHANGED_FILES"
