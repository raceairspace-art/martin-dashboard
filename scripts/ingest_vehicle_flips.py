#!/usr/bin/env python3
"""Vehicle acquisition / flip hunt (MarketPlaceMaggie, started 2026-12-08) -> data/marketplace/vehicle-flips.json.

Separate from the paused EV/SUV car search: no car-watchlist file is read or written, and the car pause
switch is untouched.

Reads (read-only, never modified):
  /workspace/vehicle-acquisition/watchlist.json            253 listings (dashboard_photo = local key photo)
  /workspace/vehicle-acquisition/daily-YYYY-MM-DD.json     criteria, counts, top10, ranked_overall,
                                                            ranked_by_category, screened_or_avoid, notes
  /workspace/vehicle-acquisition/photos/dashboard/*        key photos (copied, not modified)
Writes:
  data/marketplace/vehicle-flips.json
  data/marketplace/photos/vehicles/<file>                  hosted copies of the key photos

Every price, estimate, ROI, resale, profit, rank and note is copied as given (Maggie labels all flip
values ESTIMATES). Nothing is recomputed. Listings with no dashboard_photo keep the placeholder; no other
listing's photo is substituted. duplicate_of rows are folded into their primary card.
"""
from __future__ import annotations

import glob
import json
import os
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = Path(os.environ.get("VEHICLE_SRC", "/workspace/vehicle-acquisition"))
OUT = ROOT / "data" / "marketplace" / "vehicle-flips.json"
PHOTO_DIR = ROOT / "data" / "marketplace" / "photos" / "vehicles"
PHOTO_URL = "data/marketplace/photos/vehicles/"


def load(p):
    with open(p) as f:
        return json.load(f)


def newest_daily(src):
    rx = re.compile(r"^daily-(\d{4}-\d{2}-\d{2})\.json$")
    best = None
    for f in glob.glob(str(src / "daily-*.json")):
        m = rx.match(os.path.basename(f))
        if m and (best is None or (m.group(1), os.path.getmtime(f)) > best[0]):
            best = ((m.group(1), os.path.getmtime(f)), Path(f))
    return best[1] if best else None


def host_photo(local):
    """Copy a key photo into the repo and return its site-relative URL (None if missing)."""
    if not local:
        return None
    p = Path(local)
    if not p.is_absolute():
        # Maggie sometimes stores dashboard_photo relative to /workspace/vehicle-acquisition/.
        p = SRC / p
    if not p.is_file():
        return None
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    dst = PHOTO_DIR / p.name
    if not dst.is_file() or dst.stat().st_size != p.stat().st_size or dst.read_bytes() != p.read_bytes():
        shutil.copyfile(p, dst)
    return PHOTO_URL + p.name


def main():
    wl_path = SRC / "watchlist.json"
    if not wl_path.is_file():
        print(f"vehicle-flips: no watchlist at {wl_path}; keeping last data", file=sys.stderr)
        return 2
    wl = load(wl_path)
    rows = wl if isinstance(wl, list) else (wl.get("listings") or wl.get("candidates") or [])
    daily_path = newest_daily(SRC)
    daily = load(daily_path) if daily_path else {}
    by_id = {r["id"]: dict(r) for r in rows if isinstance(r, dict) and r.get("id")}

    top10 = [t["id"] for t in daily.get("top10") or [] if t.get("id") in by_id]
    ranked_overall = [r["id"] for r in sorted(daily.get("ranked_overall") or [], key=lambda r: r.get("rank") or 10**6) if r.get("id") in by_id]
    by_cat = {k: [i for i in v if i in by_id] for k, v in (daily.get("ranked_by_category") or {}).items()}
    screened = {s["id"]: s for s in daily.get("screened_or_avoid") or [] if s.get("id")}

    used_photos = set()
    listings = []
    for i, r in by_id.items():
        it = dict(r)
        it["photo"] = host_photo(r.get("dashboard_photo"))
        if it["photo"]:
            used_photos.add(Path(r["dashboard_photo"]).name)
        # local box paths are not published
        for k in ("dashboard_photo", "photo_local_path"):
            it.pop(k, None)
        it["photos"] = [it["photo"]] if it["photo"] else []
        it["ranked"] = i in ranked_overall
        it["top10"] = i in top10
        if i in screened and screened[i].get("reason"):
            it["screen_reason"] = it.get("screen_reason") or screened[i]["reason"]
        listings.append(it)

    # remove hosted photos no longer referenced (only inside our own photos/vehicles dir)
    if PHOTO_DIR.is_dir():
        for f in PHOTO_DIR.iterdir():
            if f.is_file() and f.name not in used_photos:
                f.unlink()

    present = {x["id"] for x in listings}
    linked = [x for x in listings if x.get("duplicate_of") in present and x["duplicate_of"] != x["id"]]
    linked_ids = {x["id"] for x in linked}
    for it in listings:
        for d in linked:
            if d["duplicate_of"] == it["id"]:
                it.setdefault("linked_listings", []).append({k: d.get(k) for k in ("id", "source", "url", "price", "location", "title", "screen_reason")})
    shown = [x for x in listings if x["id"] not in linked_ids]
    order = {i: n for n, i in enumerate(ranked_overall)}
    shown.sort(key=lambda x: (order.get(x["id"], 10**6), x.get("status") or "", x["id"]))

    def cnt(xs, k):
        o = {}
        for x in xs:
            o[str(x.get(k))] = o.get(str(x.get(k)), 0) + 1
        return o
    ranked = [x for x in shown if x["ranked"]]
    ours = {
        "tracked": len(listings), "shown": len(shown), "ranked": len(ranked),
        "meets_25pct": sum(1 for x in ranked if x.get("meets_25pct") is True),
        "screened_or_watch_shown": len(shown) - len(ranked), "folded_duplicates": len(linked_ids),
        "ranked_by_category": cnt(ranked, "category"), "status_shown": cnt(shown, "status"),
        "with_photo_shown": sum(1 for x in shown if x["photo"]),
        "without_photo_shown": [x["id"] for x in shown if not x["photo"]],
        "with_photo_all": sum(1 for x in listings if x["photo"]),
    }
    m = daily.get("counts") or {}
    check = {k: {"maggie": m.get(k), "ours": ours[k], "match": m.get(k) == ours[k]} for k in ("tracked", "ranked", "meets_25pct") if k in m}
    if "screened_or_watch" in m:
        o = ours["screened_or_watch_shown"] + ours["folded_duplicates"]
        check["screened_or_watch"] = {"maggie": m["screened_or_watch"], "ours": o, "match": m["screened_or_watch"] == o,
                                      "note": f"{ours['screened_or_watch_shown']} shown + {ours['folded_duplicates']} duplicates folded into their primary"}
    if isinstance(m.get("by_category"), dict):
        mm = {k: v.get("ranked") for k, v in m["by_category"].items() if v.get("ranked")}
        check["ranked_by_category"] = {"maggie": mm, "ours": ours["ranked_by_category"], "match": mm == ours["ranked_by_category"]}

    out = {
        "updated_at": daily.get("run_at"), "run_date": daily.get("date"), "daily_file": daily_path.name if daily_path else None,
        "criteria": daily.get("criteria"), "fee_and_roi_assumptions": daily.get("fee_and_roi_assumptions"),
        "maggie_counts": m, "counts": ours, "maggie_check": check,
        "top10": top10, "ranked_overall": ranked_overall, "ranked_by_category": by_cat,
        "changes": daily.get("changes"), "seasonal_notes": daily.get("seasonal_notes"), "run_notes": daily.get("notes"),
        "sources_checked": daily.get("sources_checked"), "sources_not_checked": daily.get("sources_not_checked"),
        "listings": shown,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    print(f"==> Vehicle flips: {ours['shown']} shown ({ours['ranked']} ranked, {ours['meets_25pct']} meet 25% ROI, "
          f"{ours['folded_duplicates']} dups folded) from {out['daily_file']}; photos {ours['with_photo_shown']}/{ours['shown']} shown "
          f"(no photo: {ours['without_photo_shown']}); hosted {len(used_photos)} files")
    for k, v in check.items():
        print(f"    check {k}: maggie {v['maggie']} / ours {v['ours']} -> {'MATCH' if v['match'] else 'DIFF'}{' (' + v['note'] + ')' if v.get('note') else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
