#!/usr/bin/env python3
"""Golf companion gear (MarketPlaceMaggie) -> data/marketplace/golf-companions.json.

Started 2026-12-08 after Michael bought the SIM2 Max irons: the active Marketplace golf hunt is now
drivers, woods/hybrids, putters and bags. The iron-set files (/workspace/golf-irons/) are history only
and are not read here.

Reads (read-only, never modified):
  /workspace/golf-companions/watchlist.json         persistent watchlist (source of truth for listing fields)
  /workspace/golf-companions/daily-YYYY-MM-DD.json  newest daily run (rank, top3, placement, counts, notes)

Writes:
  data/marketplace/golf-companions.json        what the SPA renders
  data/marketplace/golf-companions-runs.json   per-run snapshots keyed by run_at (for later diffs)

Nothing is recomputed: grades, ranks, categories, flags, prices (numbers or strings such as
"$150 (was $170)") are copied exactly as Maggie gives them. Rows with duplicate_of are folded into
their primary card (not shown separately). Car data is never read.
"""
from __future__ import annotations

import glob
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = Path(os.environ.get("GOLF_COMPANIONS_SRC", "/workspace/golf-companions"))
OUT = ROOT / "data" / "marketplace" / "golf-companions.json"
PHOTO_DIR = ROOT / "data" / "marketplace" / "photos" / "golf"
PHOTO_URL = "data/marketplace/photos/golf/"
RUNS = ROOT / "data" / "marketplace" / "golf-companions-runs.json"
KEEP_RUNS = 30
SOLD = {"sold", "removed", "sold_or_removed"}
UNCONFIRMED = ("not confirmed", "unconfirmed", "may be the same", "possibly the same", "seller names differ",
               "likely duplicate", "likely cross", "(likely")


def load(p: Path):
    with p.open() as f:
        return json.load(f)


def newest_daily(src: Path):
    rx = re.compile(r"^daily-(\d{4}-\d{2}-\d{2})\.json$")
    best = None
    for f in glob.glob(str(src / "daily-*.json")):
        m = rx.match(os.path.basename(f))
        if m:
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


def unconfirmed(c):
    text = " ".join([*(str(f) for f in (c.get("flags") or [])), str(c.get("notes") or ""),
                     str(c.get("screen_reason") or "")]).lower()
    return any(t in text for t in UNCONFIRMED)


def host_photo(local):
    """Copy Maggie's local key photo into the repo; return the site-relative URL (None if missing).
    Remote photo URLs (Facebook CDN) expire, so only the hosted copy is used."""
    if not local or not Path(local).is_file():
        return None
    import shutil
    p = Path(local)
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    dst = PHOTO_DIR / p.name
    if not dst.is_file() or dst.read_bytes() != p.read_bytes():
        shutil.copyfile(p, dst)
    return PHOTO_URL + p.name


def snap(c):
    return {k: c.get(k) for k in ("price", "status", "grade", "rank", "category", "title", "duplicate_of")}


def main() -> int:
    wl_path = SRC / "watchlist.json"
    if not wl_path.is_file():
        print(f"golf-companions: no watchlist at {wl_path}; keeping last data", file=sys.stderr)
        return 2
    wl = load(wl_path)
    daily_path = newest_daily(SRC)
    daily = load(daily_path) if daily_path else {}
    cands = [c for c in wl.get("candidates") or [] if isinstance(c, dict) and c.get("id")]
    by_id = {c["id"]: dict(c) for c in cands}
    # Daily rows only fill ids/fields the watchlist lacks; the daily file supplies placement and rank.
    ranked_rows = [r for r in daily.get("ranked") or [] if isinstance(r, dict) and r.get("id")]
    screened_rows = [r for r in daily.get("avoid_or_screened") or [] if isinstance(r, dict) and r.get("id")]
    for r in ranked_rows + screened_rows:
        by_id[r["id"]] = {**r, **by_id.get(r["id"], {})}
    rank_of = {r["id"]: r.get("rank") for r in ranked_rows}
    screened_ids = {r["id"] for r in screened_rows}
    top_ids = [t["id"] for t in daily.get("top3") or [] if isinstance(t, dict) and t.get("id") in by_id]

    listings = []
    used_photos = set()
    for i, c in by_id.items():
        item = dict(c)
        local = c.get("photo_local_path") or next((x for x in (c.get("photos") or []) if isinstance(x, str) and x.startswith("/")), None)
        hosted = host_photo(local)
        if hosted:
            used_photos.add(Path(local).name)
        item["photos"] = [hosted] if hosted else []
        item.pop("photo_local_path", None)
        item["rank"] = rank_of.get(i, c.get("rank"))
        item["ranked"] = i in rank_of
        item["top_rank"] = (top_ids.index(i) + 1) if i in top_ids else None
        if item["ranked"]:
            item["bucket"] = "ranked"
        elif i in screened_ids:
            item["bucket"] = "screened"
        else:
            item["bucket"] = "other"
        listings.append(item)
    if PHOTO_DIR.is_dir():
        for f in PHOTO_DIR.iterdir():
            if f.is_file() and f.name not in used_photos:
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
                rec["unconfirmed"] = unconfirmed(dup)
                rec["note"] = dup.get("notes")
                it.setdefault("linked_listings", []).append(rec)
    snapshot_all = listings
    listings = [x for x in listings if x["id"] not in linked_ids]

    # ---- run snapshots + diff (first companion run is a baseline; never diffed against irons) ----
    runs = load(RUNS) if RUNS.is_file() else {"runs": {}}
    run_at = daily.get("run_at") or wl.get("updated_at")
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
                key = "removed" if s["status"] in SOLD and p.get("status") not in SOLD else "status_changes"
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

    ranked = [x for x in listings if x["ranked"]]
    def count(xs, key):
        out = {}
        for x in xs:
            out[str(x.get(key))] = out.get(str(x.get(key)), 0) + 1
        return out
    ours = {
        "total_tracked": len(snapshot_all), "shown": len(listings), "ranked": len(ranked),
        "screened_shown": sum(1 for x in listings if x["bucket"] == "screened"),
        "other": sum(1 for x in listings if x["bucket"] == "other"),
        "folded": len(linked_ids),
        "by_category_ranked": count(ranked, "category"),
        "grades_ranked": count(ranked, "grade"),
        "grades_screened": count([x for x in listings if x["bucket"] == "screened"], "grade"),
        "category_shown": count(listings, "category"),
        "with_photo_shown": sum(1 for x in listings if x.get("photos")),
        "without_photo_shown": [x["id"] for x in listings if not x.get("photos")],
    }
    m = daily.get("counts") or {}
    check = {}
    for k in ("total_tracked", "ranked"):
        if k in m:
            check[k] = {"maggie": m[k], "ours": ours[k], "match": m[k] == ours[k]}
    if "avoid_or_screened" in m:
        check["avoid_or_screened"] = {"maggie": m["avoid_or_screened"], "ours": ours["screened_shown"] + ours["folded"],
                                      "match": m["avoid_or_screened"] == ours["screened_shown"] + ours["folded"],
                                      "note": f"{ours['screened_shown']} shown + {ours['folded']} folded duplicates"}
    for k in ("by_category_ranked", "grades_ranked"):
        if k in m:
            mm = {a: b for a, b in m[k].items() if b}
            check[k] = {"maggie": m[k], "ours": ours[k], "match": mm == ours[k]}
    if daily.get("new_ids") is not None and diff["baseline"]:
        check["new"] = {"maggie": len(daily["new_ids"]), "ours": len(curr), "match": len(daily["new_ids"]) == len(curr)}

    out = {
        "updated_at": run_at, "run_date": daily.get("date"), "daily_file": daily_path.name if daily_path else None,
        "source_file": str(wl_path), "search_base": wl.get("search_base"),
        "purchased_irons": (wl.get("criteria") or {}).get("purchased_irons"),
        "criteria": wl.get("criteria"), "market_notes": wl.get("market_notes"),
        "sources_checked": daily.get("sources_checked") or wl.get("sources_checked"),
        "sources_not_checked": daily.get("sources_not_checked") or wl.get("sources_not_checked_or_blocked"),
        "run_notes": daily.get("notes"), "carried_from_golf_irons": daily.get("carried_from_golf_irons"),
        "best_per_category": {k: (v.get("id") if isinstance(v, dict) else v) for k, v in (daily.get("best_per_category") or {}).items()},
        "top_3": top_ids, "maggie_counts": m, "counts": ours, "maggie_check": check, "diff": diff,
        "listings": listings,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    RUNS.write_text(json.dumps(runs, indent=2, ensure_ascii=False) + "\n")
    print(f"==> Golf companions: {ours['shown']} shown ({ours['ranked']} ranked, {ours['screened_shown']} screened, "
          f"{ours['folded']} folded dups) from {out['daily_file']}; ranked by category {ours['by_category_ranked']}; "
          f"ranked grades {ours['grades_ranked']}; {'first run (baseline)' if diff['baseline'] else 'diff vs ' + str(prev_at)}")
    for k, v in check.items():
        print(f"    check {k}: maggie {v['maggie']} / ours {v['ours']} -> {'MATCH' if v['match'] else 'DIFF'}{' (' + v['note'] + ')' if v.get('note') else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
