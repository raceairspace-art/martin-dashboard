#!/usr/bin/env python3
"""Electric guitars (MarketPlaceMaggie, started 2026-12-10) -> data/marketplace/guitars.json.

Reads (read-only, never modified):
  /workspace/guitars/dashboard-feed.json          listing fields (falls back to watchlist.json)
  /workspace/guitars/photos-for-dashboard.json    photo status / local paths (fills gaps only)
  /workspace/guitars/daily-YYYY-MM-DD[-suffix].json  newest daily run: counts, top3, ranked, avoid_or_screened, notes
  /workspace/guitars/photos/dashboard/<id>.jpg    key photos (copied, not modified)
Writes:
  data/marketplace/guitars.json
  data/marketplace/guitars-runs.json              per-run snapshots keyed by run_at (for diffs)
  data/marketplace/photos/guitars/<id>.jpg        hosted key photos

Nothing is recomputed: grades, ranks, prices, comps and flags are copied exactly as Maggie gives them.
Ranked listings keep Maggie's order (rank); everything else (AVOID, WEAK/unranked, screened) is bucket
"screened" and shown in a collapsed group. duplicate_of rows are folded into their primary card. A listing
with no photo keeps the placeholder; no other listing's photo is ever substituted. Shipping is copied
verbatim (UNKNOWN stays UNKNOWN; the UI never turns it into free).
"""
from __future__ import annotations

import glob
import json
import os
import re
import shutil
import sys
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = Path(os.environ.get("GUITARS_SRC", "/workspace/guitars"))
OUT = ROOT / "data" / "marketplace" / "guitars.json"
RUNS = ROOT / "data" / "marketplace" / "guitars-runs.json"
PHOTO_DIR = ROOT / "data" / "marketplace" / "photos" / "guitars"
PHOTO_URL = "data/marketplace/photos/guitars/"
KEEP_RUNS = 30
SOLD = {"sold", "removed", "sold_or_removed"}


def is_sold(status) -> bool:
    # Maggie also writes statuses like "removed_or_sold (absent from CL search 2026-12-11)".
    s = str(status or "").strip().lower()
    return s in SOLD or s.startswith("removed") or s.startswith("sold")


def load(p: Path):
    with p.open() as f:
        return json.load(f)


def newest_daily(src: Path):
    """Newest daily-YYYY-MM-DD[-suffix].json: latest date wins, then latest mtime (same-day suffixed files count)."""
    rx = re.compile(r"^daily-(\d{4}-\d{2}-\d{2})(?:-[A-Za-z0-9._-]+)?\.json$")
    best = None
    for f in glob.glob(str(src / "daily-*.json")):
        name = os.path.basename(f)
        m = rx.match(name)
        if not m or ".backup" in name or "backup-" in name:
            continue
        k = (m.group(1), os.path.getmtime(f))
        if best is None or k > best[0]:
            best = (k, Path(f))
    return best[1] if best else None


def run_key(ts):
    d = datetime.fromisoformat(str(ts))
    if d.tzinfo is None:
        from zoneinfo import ZoneInfo
        d = d.replace(tzinfo=ZoneInfo("America/Los_Angeles"))
    return d


def host_photo(local, used):
    if not local or not Path(local).is_file():
        return None
    p = Path(local)
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    dst = PHOTO_DIR / p.name
    if not dst.is_file() or dst.read_bytes() != p.read_bytes():
        shutil.copyfile(p, dst)
    used.add(p.name)
    return PHOTO_URL + p.name


def snap(c):
    return {k: c.get(k) for k in ("price", "status", "grade", "rank", "category", "title", "duplicate_of", "shipping")}


def main() -> int:
    feed_path = SRC / "dashboard-feed.json"
    if not feed_path.is_file():
        feed_path = SRC / "watchlist.json"
    if not feed_path.is_file():
        print(f"guitars: no dashboard-feed.json/watchlist.json in {SRC}; keeping last data", file=sys.stderr)
        return 2
    feed = load(feed_path)
    daily_path = newest_daily(SRC)
    daily = load(daily_path) if daily_path else {}
    cands = [c for c in feed.get("candidates") or [] if isinstance(c, dict) and c.get("id")]
    by_id = {c["id"]: dict(c) for c in cands}
    ranked_rows = [r for r in daily.get("ranked") or [] if isinstance(r, dict) and r.get("id")]
    screened_rows = [r for r in daily.get("avoid_or_screened") or [] if isinstance(r, dict) and r.get("id")]
    for r in ranked_rows + screened_rows:
        by_id[r["id"]] = {**r, **by_id.get(r["id"], {})}
    # Maggie's rank: the daily ranked list wins; fall back to the feed's rank field when there is no daily.
    if ranked_rows:
        rank_of = {r["id"]: (r.get("rank") if r.get("rank") is not None else by_id[r["id"]].get("rank")) for r in ranked_rows}
    else:
        rank_of = {i: c.get("rank") for i, c in by_id.items() if c.get("rank") is not None}
    top_ids = [t["id"] for t in daily.get("top3") or [] if isinstance(t, dict) and t.get("id") in by_id]
    top_source = "daily top3"
    if not daily.get("top3"):
        # Summary-only daily file (e.g. daily-2026-12-11.json has no ranked/top3): keep Maggie's order from the
        # feed's rank field, and take the Top 3 from the first three ranked listings in that order.
        ranked_now = sorted((i for i in rank_of if rank_of[i] is not None and i in by_id), key=lambda i: rank_of[i])
        top_ids = ranked_now[:3]
        top_source = "first three ranked listings by the feed's rank (daily file has no top3)"

    # photos-for-dashboard.json only fills gaps (local path / status) when the feed row lacks them
    photo_rows = {}
    pp = SRC / "photos-for-dashboard.json"
    if pp.is_file():
        try:
            rows = load(pp)
            rows = rows.get("photos") if isinstance(rows, dict) else rows
            photo_rows = {r["id"]: r for r in rows or [] if isinstance(r, dict) and r.get("id")}
        except (OSError, json.JSONDecodeError):
            pass

    used = set()
    listings = []
    for i, c in by_id.items():
        item = dict(c)
        local = c.get("photo_local_path") or next((x for x in (c.get("photos") or []) if isinstance(x, str) and x.startswith("/")), None)
        if not local and photo_rows.get(i, {}).get("status") == "downloaded":
            local = photo_rows[i].get("photo_local_path")
        # Only this listing's own file: <id>.jpg. Never fall back to another listing's photo.
        if local and Path(local).stem != i:
            local = None
        hosted = host_photo(local, used)
        item["photos"] = [hosted] if hosted else []
        item.pop("photo_local_path", None)
        item["rank"] = rank_of.get(i)
        item["ranked"] = i in rank_of and rank_of.get(i) is not None
        item["top_rank"] = (top_ids.index(i) + 1) if i in top_ids else None
        item["bucket"] = "ranked" if item["ranked"] else "screened"
        listings.append(item)
    if PHOTO_DIR.is_dir():
        for f in PHOTO_DIR.iterdir():
            if f.is_file() and f.name not in used:
                f.unlink()
    listings.sort(key=lambda x: (0 if x["ranked"] else 1, x["rank"] if x["rank"] is not None else 10**6))

    # ---- fold duplicates into their primary ----
    present = {x["id"] for x in listings}
    linked = [x for x in listings if x.get("duplicate_of") and x["duplicate_of"] in present
              and x["duplicate_of"] != x["id"] and str(x.get("status") or "") not in SOLD]
    linked_ids = {x["id"] for x in linked}
    for it in listings:
        for dup in linked:
            if dup["duplicate_of"] == it["id"]:
                rec = {k: dup.get(k) for k in ("id", "source", "url", "price", "location", "seller_type", "status", "title")}
                rec["note"] = dup.get("screen_reason")
                it.setdefault("linked_listings", []).append(rec)
    snapshot_all = listings
    listings = [x for x in listings if x["id"] not in linked_ids]

    # ---- run snapshots + diff ----
    runs = load(RUNS) if RUNS.is_file() else {"runs": {}}
    run_at = daily.get("run_at") or feed.get("updated_at")
    if isinstance(run_at, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", run_at):
        # Date-only stamp (daily-2026-12-11.json has no run_at): browsers read it as UTC midnight, which shows as
        # the previous evening PT. Use the feed file's modification time instead when it falls on that date.
        mt = datetime.fromtimestamp(feed_path.stat().st_mtime, ZoneInfo("America/Los_Angeles"))
        if mt.date().isoformat() == run_at:
            run_at = mt.isoformat(timespec="seconds")
    me = run_key(run_at)
    earlier = sorted((k for k in runs["runs"] if run_key(k) < me), key=run_key)
    prev_at = earlier[-1] if earlier else None
    prev = (runs["runs"].get(prev_at) or {}).get("listings") or {}
    curr = {c["id"]: snap(c) for c in snapshot_all}
    diff = {"baseline": prev_at is None, "first_run": bool(daily.get("first_run")) or prev_at is None,
            "prev_run": prev_at, "run": run_at, "new": [], "price_changes": [], "status_changes": [],
            "grade_changes": [], "removed": [], "dropped": []}
    if prev_at:
        for i, s in curr.items():
            if i in linked_ids:
                continue
            p = prev.get(i)
            if p is None:
                diff["new"].append({"id": i, "title": s["title"], "price": s["price"], "grade": s["grade"], "category": s["category"]})
                continue
            if p.get("price") != s["price"]:
                diff["price_changes"].append({"id": i, "title": s["title"], "from": p.get("price"), "to": s["price"]})
            if p.get("status") != s["status"]:
                key = "removed" if is_sold(s["status"]) and not is_sold(p.get("status")) else "status_changes"
                diff[key].append({"id": i, "title": s["title"], "from": p.get("status"), "to": s["status"], "last_price": s["price"]})
            if p.get("grade") != s["grade"]:
                diff["grade_changes"].append({"id": i, "title": s["title"], "from": p.get("grade"), "to": s["grade"]})
        for i, p in prev.items():
            if i not in curr:
                diff["dropped"].append({"id": i, "title": p.get("title"), "last_price": p.get("price")})
    else:
        diff["new_count"] = len(curr)
    runs["runs"][run_at] = {"date": daily.get("date"), "listings": curr}
    for k in sorted(runs["runs"], key=run_key)[:-KEEP_RUNS]:
        del runs["runs"][k]

    def count(xs, key):
        out = {}
        for x in xs:
            out[str(x.get(key))] = out.get(str(x.get(key)), 0) + 1
        return out

    ranked = [x for x in listings if x["ranked"]]
    screened = [x for x in listings if not x["ranked"]]
    ours = {
        "total_tracked": len(snapshot_all), "shown": len(listings), "ranked": len(ranked),
        "screened": len(screened), "folded": len(linked_ids),
        "by_category_ranked": count(ranked, "category"), "grades_ranked": count(ranked, "grade"),
        "grades_screened": count(screened, "grade"), "by_source": count(snapshot_all, "source"),
        "with_photo_shown": sum(1 for x in listings if x.get("photos")),
        "without_photo_shown": [x["id"] for x in listings if not x.get("photos")],
        "with_photo_ranked": sum(1 for x in ranked if x.get("photos")),
        "without_photo_ranked": [x["id"] for x in ranked if not x.get("photos")],
        "with_photo_all": sum(1 for x in snapshot_all if x.get("photos")),
    }
    m = daily.get("counts") or {}
    check = {}
    pairs = {"total_tracked": ours["total_tracked"], "ranked": ours["ranked"],
             "avoid_or_screened": ours["screened"] + ours["folded"], "with_photos": ours["with_photo_all"]}
    for k, v in pairs.items():
        if k in m:
            check[k] = {"maggie": m[k], "ours": v, "match": m[k] == v}
    for k in ("by_category_ranked", "grades_ranked", "by_source"):
        if k in m:
            mine = ours["by_source"] if k == "by_source" else ours[k]
            mm = {a: b for a, b in m[k].items() if b}
            check[k] = {"maggie": m[k], "ours": mine, "match": mm == mine}

    if daily.get("best_per_category"):
        best_per_category = {k: (v.get("id") if isinstance(v, dict) else v) for k, v in daily["best_per_category"].items()}
    else:
        # No best_per_category in this daily: best = lowest Maggie rank within each category.
        best_per_category = {}
        for i in sorted((i for i in rank_of if rank_of[i] is not None and i in by_id), key=lambda i: rank_of[i]):
            best_per_category.setdefault(str(by_id[i].get("category")), i)
    out = {
        "updated_at": run_at, "run_date": daily.get("date"), "daily_file": daily_path.name if daily_path else None,
        "source_file": str(feed_path), "search_base": feed.get("search_base"),
        "criteria": feed.get("criteria"), "market_notes": feed.get("market_notes"),
        "sources_checked": daily.get("sources_checked") or feed.get("sources_checked"),
        "sources_not_checked": daily.get("sources_not_checked") or feed.get("sources_not_checked_or_blocked"),
        "run_notes": ([daily["notes"]] if isinstance(daily.get("notes"), str) else (daily.get("notes") or [])),
        "best_per_category": best_per_category, "top_3_source": top_source,
        "top_3": top_ids, "maggie_counts": m, "counts": ours, "maggie_check": check, "diff": diff,
        "listings": listings,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    RUNS.write_text(json.dumps(runs, indent=2, ensure_ascii=False) + "\n")
    print(f"==> Guitars: {ours['shown']} shown ({ours['ranked']} ranked, {ours['screened']} screened, {ours['folded']} folded dups) "
          f"from {out['daily_file']}; ranked grades {ours['grades_ranked']}; photos {ours['with_photo_shown']}/{ours['shown']} shown; "
          f"{'first run (baseline)' if diff['baseline'] else 'diff vs ' + str(prev_at)}")
    for k, v in check.items():
        print(f"    check {k}: maggie {v['maggie']} / ours {v['ours']} -> {'MATCH' if v['match'] else 'DIFF'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
