#!/usr/bin/env bash
# Build static Martin Dashboard into dist/ (same-origin JSON, no backend).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
WATCHLIST_SRC="${WATCHLIST_SRC:-/workspace/mach-e-watchlist.json}"
HUNT_GLOB="${HUNT_GLOB:-/workspace/mach-e-daily-hunt-*.json}"

# Marketplace pause switch: config/marketplace.env (exported env var wins).
_ENV_PAUSED="${MARKETPLACE_PAUSED:-}"
if [[ -f "$ROOT/config/marketplace.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT/config/marketplace.env"
fi
[[ -n "$_ENV_PAUSED" ]] && MARKETPLACE_PAUSED="$_ENV_PAUSED"
MARKETPLACE_PAUSED="${MARKETPLACE_PAUSED:-0}"
MARKETPLACE_PAUSED_SINCE="${MARKETPLACE_PAUSED_SINCE:-}"
MARKETPLACE_PAUSED_MESSAGE="${MARKETPLACE_PAUSED_MESSAGE:-Marketplace paused — no active searches}"
export MARKETPLACE_PAUSED MARKETPLACE_PAUSED_SINCE MARKETPLACE_PAUSED_MESSAGE

echo "==> Cleaning $DIST"
rm -rf "$DIST"
mkdir -p "$DIST/data/marketplace" \
         "$DIST/data/systems-training/learner_reports" \
         "$DIST/data/systems-training/sessions" \
         "$DIST/css" \
         "$DIST/js" \
         "$DIST/modules"

echo "==> Copying app shell"
cp "$ROOT/app/index.html" "$DIST/index.html"
# TV home display (kiosk.html): reads the same data/*.json files as the tabs; no kiosk dataset.
[[ -f "$ROOT/app/kiosk.html" ]] && cp "$ROOT/app/kiosk.html" "$DIST/kiosk.html"
cp -R "$ROOT/app/css/." "$DIST/css/"
cp -R "$ROOT/app/js/." "$DIST/js/"

echo "==> Copying modules"
cp -R "$ROOT/modules/." "$DIST/modules/"

echo "==> Copying Martin data projections"
# Training mirror (progress, deltas, sessions)
if [[ -d "$ROOT/data/systems-training" ]]; then
  cp -R "$ROOT/data/systems-training/." "$DIST/data/systems-training/"
fi

# Keep the ingest-produced metadata index in dist while ensuring its id list
# matches the session files copied above (static SPA still consumes session_ids).
SESS_DIR="$DIST/data/systems-training/sessions"
export SESS_DIR
python3 - <<'PY'
import json, os
from pathlib import Path
from datetime import datetime

sess_dir = Path(os.environ["SESS_DIR"])
out = sess_dir.parent / "sessions_index.json"
try:
    index = json.loads(out.read_text()) if out.is_file() else {}
except (OSError, json.JSONDecodeError):
    index = {}
ids = sorted(p.stem for p in sess_dir.glob("*.json") if p.is_file())
existing = {
    item.get("session_id"): item
    for item in index.get("sessions", [])
    if isinstance(item, dict) and item.get("session_id")
}
metadata = []
for sid in ids:
    item = existing.get(sid)
    if item is None:
        try:
            session = json.loads((sess_dir / f"{sid}.json").read_text())
        except (OSError, json.JSONDecodeError):
            session = {}
        item = {
            "session_id": sid,
            "title": session.get("title") or session.get("topic") or sid,
            "status": session.get("status") or (session.get("progress") or {}).get("status", "unknown"),
        }
    metadata.append(item)
index["session_ids"] = ids
index["sessions"] = metadata
index.setdefault("updated_at", datetime.now().astimezone().isoformat(timespec="seconds"))
out.write_text(json.dumps(index, indent=2) + "\n")
print(f"sessions_index: {len(ids)} session(s) → {out}")
PY

# Activity feed: copied as-is when live; marketplace items dropped when paused.
FEED_SRC="$ROOT/data/dashboard_feed.json" FEED_OUT="$DIST/data/dashboard_feed.json" python3 - <<'PY'
import json, os
src, out = os.environ["FEED_SRC"], os.environ["FEED_OUT"]
paused = os.environ.get("MARKETPLACE_PAUSED") == "1"
try:
    feed = json.load(open(src)) if os.path.isfile(src) else {"updated_at": None, "items": []}
except (OSError, json.JSONDecodeError):
    feed = {"updated_at": None, "items": []}
items = feed.get("items") or []
if paused:
    kept = [i for i in items if not (isinstance(i, dict) and (i.get("module_id") == "marketplace" or i.get("bot_id") == "maggie_marketplace"))]
    print(f"==> Feed: dropped {len(items) - len(kept)} marketplace item(s) (paused), kept {len(kept)}")
    stamps = sorted(str(i.get("ts")) for i in kept if isinstance(i, dict) and i.get("ts"))
    feed = dict(feed, items=kept, updated_at=(stamps[-1] if stamps else None))
with open(out, "w") as f:
    json.dump(feed, f, indent=2); f.write("\n")
PY

# Calendar: minimal public projection made by scripts/ingest_calendar.py
# (title/start/end/all_day only). Raw connector dumps never enter the repo.
mkdir -p "$DIST/data/calendar"
if [[ -f "$ROOT/data/calendar/events.json" ]]; then
  cp "$ROOT/data/calendar/events.json" "$DIST/data/calendar/events.json"
  echo "==> Calendar baked: $(python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));print(len(d["events"]),"events,",", ".join(d["months"]))' "$ROOT/data/calendar/events.json")"
else
  echo "==> No data/calendar/events.json (Calendar tab will show an empty state)"
fi

# Black Friday 2026: merge read-only sweeps (/workspace/black-friday-2026 or $BF_SRC) into
# data/black-friday/deals.json and mirror deal images (cached in data/black-friday/img).
# Non-fatal: if the ingest fails, the last committed deals.json is published as-is.
# BF_NO_FETCH=1 skips network image fetches (cached images only).
python3 "$ROOT/scripts/ingest_black_friday.py" ${BF_NO_FETCH:+--no-fetch} || echo "WARNING: Black Friday ingest failed; using last data"
mkdir -p "$DIST/data/black-friday/img"
if [[ -f "$ROOT/data/black-friday/deals.json" ]]; then
  cp "$ROOT/data/black-friday/deals.json" "$DIST/data/black-friday/deals.json"
  cp "$ROOT"/data/black-friday/img/* "$DIST/data/black-friday/img/" 2>/dev/null || true
else
  echo "==> No Black Friday data (tab shows an empty state)"
fi

# Weather: Open-Meteo forecast (fetched now) + GoodWeatherGordon's newest
# /workspace/weather/low-wind-YYYY-MM-DD.json (read-only) -> data/weather/forecast.json.
# Non-fatal: if Open-Meteo is down the page shows Gordon's headline ratings only.
# WEATHER_NO_FETCH=1 skips the network fetch.
python3 "$ROOT/scripts/fetch_weather.py" || echo "WARNING: weather step failed; using last data"
mkdir -p "$DIST/data/weather"
if [[ -f "$ROOT/data/weather/forecast.json" ]]; then
  cp "$ROOT/data/weather/forecast.json" "$DIST/data/weather/forecast.json"
else
  echo "==> No weather data (Weather tab shows an empty state)"
fi

# Golf Irons (MarketPlaceMaggie): /workspace/golf-irons/watchlist.json + newest daily-YYYY-MM-DD.json
# (read-only) -> data/marketplace/golf-irons.json. Independent of the car pause switch: no car data
# is read or baked. Non-fatal: if the ingest fails, the last committed golf-irons.json is published.
# Iron-set hunt finished 2026-12-08 (SIM2 Max bought). The iron ingest is no longer run: the last committed
# golf-irons.json is published unchanged as history. Re-enable with GOLF_IRONS_INGEST=1 if ever needed.
if [[ "${GOLF_IRONS_INGEST:-0}" == "1" ]]; then
  python3 "$ROOT/scripts/ingest_golf_irons.py" || echo "WARNING: golf irons ingest failed; using last data"
fi
if [[ -f "$ROOT/data/marketplace/golf-irons.json" ]]; then
  cp "$ROOT/data/marketplace/golf-irons.json" "$DIST/data/marketplace/golf-irons.json"
else
  echo "==> No golf irons data (Golf Irons section shows an empty state)"
fi

# Golf companion gear (MarketPlaceMaggie, active golf hunt since 2026-12-08): /workspace/golf-companions/
# watchlist.json + newest daily-YYYY-MM-DD.json (read-only) -> data/marketplace/golf-companions.json.
# Independent of the car pause. Non-fatal: on failure the last committed file is published.
python3 "$ROOT/scripts/ingest_golf_companions.py" || echo "WARNING: golf companions ingest failed; using last data"
if [[ -f "$ROOT/data/marketplace/golf-companions.json" ]]; then
  cp "$ROOT/data/marketplace/golf-companions.json" "$DIST/data/marketplace/golf-companions.json"
else
  echo "==> No golf companions data (Golf Gear section shows an empty state)"
fi

# Electric guitars (MarketPlaceMaggie, since 2026-12-10): /workspace/guitars/ dashboard-feed.json + newest
# daily-YYYY-MM-DD[-suffix].json (read-only) -> data/marketplace/guitars.json + hosted key photos.
# Independent of the car pause. Non-fatal: on failure the last committed file is published.
# Paused 2026-12-13: Michael took electric guitars off the deal search and approved removing the section.
# The ingest is no longer run and no guitar data is published. scripts/ingest_guitars.py stays in the repo.
# Re-enable with GUITARS_INGEST=1 (then restore data/marketplace/guitars*.json, the guitar photos, and the UI hooks;
# see the 2026-12-13 "Remove Electric Guitars" commit).
if [[ "${GUITARS_INGEST:-0}" == "1" ]]; then
  python3 "$ROOT/scripts/ingest_guitars.py" || echo "WARNING: guitars ingest failed; using last data"
  if [[ -f "$ROOT/data/marketplace/guitars.json" ]]; then
    cp "$ROOT/data/marketplace/guitars.json" "$DIST/data/marketplace/guitars.json"
  fi
else
  echo "==> Guitars ingest paused (set GUITARS_INGEST=1 to re-enable); no guitar data published"
  # Never serve leftover guitar data, photos, or renderer while paused.
  rm -rf "$DIST/data/marketplace/guitars.json" "$DIST/data/marketplace/guitars-runs.json"          "$DIST/data/marketplace/photos/guitars" "$DIST/modules/marketplace/guitars.js"
fi

# Vehicle acquisition / flip hunt (MarketPlaceMaggie, since 2026-12-08): /workspace/vehicle-acquisition/
# (read-only) -> data/marketplace/vehicle-flips.json + hosted key photos. Separate from the paused car
# search (no car watchlist is read). Non-fatal: on failure the last committed file is published.
python3 "$ROOT/scripts/ingest_vehicle_flips.py" || echo "WARNING: vehicle flips ingest failed; using last data"
if [[ -f "$ROOT/data/marketplace/vehicle-flips.json" ]]; then
  cp "$ROOT/data/marketplace/vehicle-flips.json" "$DIST/data/marketplace/vehicle-flips.json"
fi
# Hosted key photos for golf gear and vehicle cards (copied from Maggie's local files by the ingests).
if [[ -d "$ROOT/data/marketplace/photos" ]]; then
  mkdir -p "$DIST/data/marketplace/photos"
  cp -R "$ROOT/data/marketplace/photos/." "$DIST/data/marketplace/photos/"
fi

# Marketplace status (always written; the SPA reads it before any car data).
python3 - "$DIST/data/marketplace/status.json" <<'PY'
import json, os, sys
paused = os.environ.get("MARKETPLACE_PAUSED") == "1"
doc = {"paused": paused}
if paused:
    doc.update(since=os.environ.get("MARKETPLACE_PAUSED_SINCE") or None,
               message=os.environ.get("MARKETPLACE_PAUSED_MESSAGE"))
json.dump(doc, open(sys.argv[1], "w"), indent=2, ensure_ascii=False)
print(f"==> Marketplace status: {'PAUSED' if paused else 'live'}")
PY

if [[ "$MARKETPLACE_PAUSED" == "1" ]]; then
  echo "==> Marketplace PAUSED (config/marketplace.env): skipping watchlist, daily hunt,"
  echo "    special searches, last_diff and favorites. Sources in /workspace untouched."
else
# Marketplace Martin-owned overlays
if [[ -f "$ROOT/data/marketplace/favorites.json" ]]; then
  cp "$ROOT/data/marketplace/favorites.json" "$DIST/data/marketplace/favorites.json"
else
  printf '%s\n' '{"updated_at":null,"items":[]}' > "$DIST/data/marketplace/favorites.json"
fi
if [[ -f "$ROOT/data/marketplace/last_diff.json" ]]; then
  cp "$ROOT/data/marketplace/last_diff.json" "$DIST/data/marketplace/last_diff.json"
fi

echo "==> Baking Maggie watchlist (read-only copy; does not modify source)"
if [[ ! -f "$WATCHLIST_SRC" ]]; then
  echo "ERROR: watchlist not found at $WATCHLIST_SRC" >&2
  exit 1
fi
cp "$WATCHLIST_SRC" "$DIST/data/marketplace/watchlist.json"

# Latest daily hunt: prefer YYYY-MM-DD in filename (desc), then mtime (desc).
# Lexicographic basename alone is wrong: "...-07-local-refactor.json" sorts
# BEFORE "...-07.json" because '-' < '.'.
latest_hunt=""
# shellcheck disable=SC2086
export HUNT_GLOB
latest_hunt="$(python3 - <<'PY'
import glob, os, re
pat = os.environ.get("HUNT_GLOB", "/workspace/mach-e-daily-hunt-*.json")
files = [f for f in glob.glob(pat) if os.path.isfile(f)]
date_re = re.compile(r"(\d{4}-\d{2}-\d{2})")

def key(path):
    base = os.path.basename(path)
    m = date_re.search(base)
    date = m.group(1) if m else "0000-00-00"
    try:
        mtime = os.path.getmtime(path)
    except OSError:
        mtime = 0.0
    return (date, mtime)

if not files:
    print("")
else:
    best = max(files, key=key)
    print(best)
PY
)"
if [[ -n "$latest_hunt" ]]; then
  echo "==> Baking daily hunt: $latest_hunt"
  cp "$latest_hunt" "$DIST/data/marketplace/daily_hunt.json"
else
  echo "==> No daily hunt file found (NEW/drops/sold will be placeholders)"
fi

# One-off special searches: /workspace/<slug>-search-YYYY-MM-DD.json (+ optional .md)
# Copied read-only into dist/data/marketplace/searches/ with an index.json.
# Never merged into the watchlist, never diffed/snapshotted.
SEARCH_GLOB="${SEARCH_GLOB:-/workspace/*-search-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].json}"
SEARCH_OUT="$DIST/data/marketplace/searches"
mkdir -p "$SEARCH_OUT"
export SEARCH_GLOB SEARCH_OUT
python3 - <<'PY'
import glob, json, os, re, shutil
pat = os.environ["SEARCH_GLOB"]; out = os.environ["SEARCH_OUT"]
rx = re.compile(r"^(?P<slug>.+-search-(?P<date>\d{4}-\d{2}-\d{2}))\.json$")
entries = []
for src in sorted(glob.glob(pat)):
    base = os.path.basename(src)
    m = rx.match(base)
    if not m or not os.path.isfile(src):
        continue
    try:
        with open(src) as f:
            doc = json.load(f)
    except Exception as e:
        print(f"    skip {base}: {e}")
        continue
    slug = m.group("slug")
    shutil.copyfile(src, os.path.join(out, base))
    md_src = src[:-5] + ".md"
    md_name = None
    if os.path.isfile(md_src):
        md_name = os.path.basename(md_src)
        shutil.copyfile(md_src, os.path.join(out, md_name))
    def n(key):
        v = doc.get(key) if isinstance(doc, dict) else None
        return len(v) if isinstance(v, list) else None
    entries.append({
        "slug": slug,
        "date": m.group("date"),
        "file": base,
        "md": md_name,
        "scope": doc.get("scope") if isinstance(doc, dict) else None,
        "generated": doc.get("generated") if isinstance(doc, dict) else None,
        "ranked_count": n("ranked"),
        "rejects_count": n("rejects"),
        "candidates_count": n("candidates"),
    })
    print(f"    search: {base}" + (f" (+ {md_name})" if md_name else ""))
entries.sort(key=lambda e: (e["date"], e["slug"]), reverse=True)
with open(os.path.join(out, "index.json"), "w") as f:
    json.dump({"searches": entries}, f, indent=2)
    f.write("\n")
print(f"==> Special searches baked: {len(entries)}")
PY
fi

# Personal photo library (data/photos: manifest.json + img/ + thumb/): published as-is; the kiosk and the
# Photos tab both read it. Originals are never in the repo. Manage with scripts/photos.py (see PHOTOS.md).
mkdir -p "$DIST/data/photos"
if [[ -f "$ROOT/data/photos/manifest.json" ]]; then
  cp -R "$ROOT/data/photos/." "$DIST/data/photos/"
  find "$DIST/data/photos" -name .gitkeep -delete
  echo "==> Photos: $(python3 -c 'import json,sys;d=json.load(open(sys.argv[1]))["photos"];print(len(d),"in library,",sum(1 for p in d if p.get("enabled",True)),"enabled")' "$ROOT/data/photos/manifest.json")"
else
  printf '%s\n' '{"version":1,"updated_at":null,"photos":[]}' > "$DIST/data/photos/manifest.json"
  echo "==> No data/photos/manifest.json (empty photo library)"
fi

# YouTube "New on YouTube" kiosk slide: data/youtube/channels.json (edited on the Photos & Channels tab) ->
# data/youtube/videos.json via the public channel RSS feeds (no API key, no topic search). Non-fatal: on failure the last file is kept.
# YOUTUBE_NO_FETCH=1 skips the fetch. The GitHub Action staged in scripts/ci/youtube-refresh.yml (once installed as
# .github/workflows/youtube-refresh.yml) refreshes the published videos.json on gh-pages twice a day.
python3 "$ROOT/scripts/fetch_youtube.py" || echo "WARNING: YouTube step failed; using last data"
mkdir -p "$DIST/data/youtube"
cp "$ROOT"/data/youtube/*.json "$DIST/data/youtube/" 2>/dev/null || echo "==> No YouTube data (slide shows an empty state)"

echo "==> Cache-busting"
# Versioned query strings: each css/js tag in index.html gets ?v=<md5 of that file>; the build id (hash of
# every file in dist except index.html) goes into <meta name="martin-build"> and window.MARTIN_BUILD, which
# data.js appends to every JSON fetch. index.html itself carries no-cache meta tags.
DIST="$DIST" python3 - <<'PY'
import hashlib, os, re
from pathlib import Path
dist = Path(os.environ["DIST"])
idx = dist / "index.html"
h = hashlib.sha256()
for p in sorted(x for x in dist.rglob("*") if x.is_file() and x != idx):
    h.update(str(p.relative_to(dist)).encode()); h.update(hashlib.md5(p.read_bytes()).digest())
build = h.hexdigest()[:12]
s = idx.read_text()
n = 0
def ver(m):
    global n
    f = dist / m.group(2)
    if not f.is_file():
        return m.group(0)
    n += 1
    return f'{m.group(1)}="{m.group(2)}?v={hashlib.md5(f.read_bytes()).hexdigest()[:10]}"'
s = re.sub(r'\b(href|src)="((?:css|js|modules)/[^"?#]+\.(?:css|js))"', ver, s)
s = s.replace("</title>", f'</title>\n  <meta name="martin-build" content="{build}" />', 1)
s = s.replace("  <script src=", f'  <script>window.MARTIN_BUILD = "{build}";</script>\n  <script src=', 1)
idx.write_text(s)
kio = dist / "kiosk.html"
if kio.is_file():
    kio.write_text(re.sub(r'\b(href|src)="((?:css|js|modules)/[^"?#]+\.(?:css|js))"', ver, kio.read_text()))
print(f"==> Build {build}: versioned {n} asset tag(s); data fetches use ?v={build}")
PY

echo "==> Done. Serve with:"
echo "    cd $DIST && python3 -m http.server 8765"
echo "    Open http://127.0.0.1:8765/"
