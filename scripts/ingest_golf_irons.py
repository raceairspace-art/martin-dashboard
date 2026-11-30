#!/usr/bin/env python3
"""Golf Irons (MarketPlaceMaggie) -> data/marketplace/golf-irons.json.

Reads (read-only, never modified):
  /workspace/golf-irons/watchlist.json            persistent watchlist (stable ids, price_history, grade, status)
  /workspace/golf-irons/daily-YYYY-MM-DD.json     newest daily run (ranked_best order, top_3 reasons)

Writes:
  data/marketplace/golf-irons.json                what the SPA renders (listings + diff + run meta)
  data/marketplace/golf-irons-runs.json           per-run snapshots (id -> price/total/status/grade)

Diff (id + price + status): the current run is compared with the snapshot of the most recent
EARLIER run date, so re-running the ingest/build on the same day is idempotent.
  new            id not present in the previous run
  price_changes  ask_price or total_est changed
  status_changes status changed (e.g. active -> sold / removed / out_of_stock)
  grade_changes  grade changed (informational)
  dropped        id was in the previous run but is gone from the watchlist (treated as removed)
The first run has no baseline: everything counts as new and is flagged baseline=true.

Nothing is invented: every price, grade, value note and field is copied from Maggie's files.
Car data is never read here (Marketplace cars stay paused).
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = Path(os.environ.get("GOLF_SRC", "/workspace/golf-irons"))
OUT = ROOT / "data" / "marketplace" / "golf-irons.json"
RUNS = ROOT / "data" / "marketplace" / "golf-irons-runs.json"
KEEP_RUNS = 30
GRADES = ["EXCEPTIONAL", "STRONG", "FAIR", "WEAK", "AVOID"]

FIELDS = [
    "id", "first_seen", "last_seen", "status", "grade", "model", "year", "condition", "shafts",
    "flex", "included_clubs", "n_clubs", "hand", "ask_price", "shipping", "total_est", "currency",
    "url", "link_verified", "seller_type", "location", "distance_mi", "source",
    "value_vs_sim2_max_650", "flags", "price_history", "notes", "rank_exclude",
    "photos", "image", "image_url",  # only passed through if Maggie ever provides them
]


def load(p: Path):
    with p.open() as f:
        return json.load(f)


def newest_daily(src: Path) -> Path | None:
    rx = re.compile(r"^daily-(\d{4}-\d{2}-\d{2})\.json$")
    best = None
    for f in glob.glob(str(src / "daily-*.json")):
        m = rx.match(os.path.basename(f))
        if m and os.path.isfile(f):
            k = (m.group(1), os.path.getmtime(f))
            if best is None or k > best[0]:
                best = (k, Path(f))
    return best[1] if best else None


def snap(c: dict) -> dict:
    return {k: c.get(k) for k in ("ask_price", "total_est", "status", "grade", "model")}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--src", type=Path, default=SRC_DIR)
    ap.add_argument("--daily", type=Path, default=None, help="daily file (default: newest daily-YYYY-MM-DD.json)")
    a = ap.parse_args()

    wl_path = a.src / "watchlist.json"
    if not wl_path.is_file():
        print(f"golf-irons: no watchlist at {wl_path}; keeping last data", file=sys.stderr)
        return 2
    wl = load(wl_path)
    daily_path = a.daily or newest_daily(a.src)
    daily = load(daily_path) if daily_path and daily_path.is_file() else {}
    run_date = daily.get("date") or (str(wl.get("updated_at") or "")[:10]) or datetime.now().strftime("%Y-%m-%d")

    cands = [c for c in (wl.get("candidates") or []) if isinstance(c, dict) and c.get("id")]
    by_id = {c["id"]: c for c in cands}
    # Daily rows override watchlist rows for the same id (they are the newer snapshot of that run).
    for row in (daily.get("ranked_best") or []) + (daily.get("avoid_or_oos") or []):
        if isinstance(row, dict) and row.get("id"):
            by_id[row["id"]] = {**by_id.get(row["id"], {}), **row}

    ranked_ids = [r["id"] for r in daily.get("ranked_best") or [] if isinstance(r, dict) and r.get("id") in by_id]
    top3 = [t for t in daily.get("top_3") or [] if isinstance(t, dict) and t.get("id") in by_id]
    top_rank = {t["id"]: i + 1 for i, t in enumerate(top3)}
    top_reason = {t["id"]: t.get("reason") for t in top3}

    listings = []
    order = ranked_ids + [i for i in by_id if i not in ranked_ids]
    for i in order:
        c = by_id[i]
        item = {k: c[k] for k in FIELDS if k in c}
        item["rank"] = (ranked_ids.index(i) + 1) if i in ranked_ids else None
        item["ranked"] = i in ranked_ids
        item["top_rank"] = top_rank.get(i)
        item["top_reason"] = top_reason.get(i)
        listings.append(item)

    # ---- diff vs previous run snapshot ----
    runs = load(RUNS) if RUNS.is_file() else {"runs": {}}
    prev_dates = sorted(d for d in runs.get("runs", {}) if d < run_date)
    prev_date = prev_dates[-1] if prev_dates else None
    prev = runs["runs"][prev_date] if prev_date else {}
    curr = {c["id"]: snap(c) for c in listings}

    diff = {"baseline": prev_date is None, "prev_run": prev_date, "run": run_date,
            "new": [], "price_changes": [], "status_changes": [], "grade_changes": [], "dropped": []}
    for i, s in curr.items():
        p = prev.get(i)
        if p is None:
            diff["new"].append({"id": i, "model": s["model"], "ask_price": s["ask_price"], "grade": s["grade"]})
            continue
        if p.get("ask_price") != s["ask_price"] or p.get("total_est") != s["total_est"]:
            diff["price_changes"].append({"id": i, "model": s["model"], "from": p.get("ask_price"), "to": s["ask_price"],
                                          "total_from": p.get("total_est"), "total_to": s["total_est"]})
        if p.get("status") != s["status"]:
            diff["status_changes"].append({"id": i, "model": s["model"], "from": p.get("status"), "to": s["status"]})
        if p.get("grade") != s["grade"]:
            diff["grade_changes"].append({"id": i, "model": s["model"], "from": p.get("grade"), "to": s["grade"]})
    for i, p in prev.items():
        if i not in curr:
            diff["dropped"].append({"id": i, "model": p.get("model"), "last_price": p.get("ask_price"), "last_status": p.get("status")})
    change_by_id = {}
    for key in ("new", "price_changes", "status_changes", "grade_changes"):
        for e in diff[key]:
            change_by_id.setdefault(e["id"], []).append(key)
    for it in listings:
        it["changes"] = [] if diff["baseline"] else change_by_id.get(it["id"], [])

    runs.setdefault("runs", {})[run_date] = curr
    for d in sorted(runs["runs"])[:-KEEP_RUNS]:
        del runs["runs"][d]

    grade_counts = {g: sum(1 for x in listings if x.get("grade") == g) for g in GRADES}
    out = {
        "updated_at": daily.get("run_at") or wl.get("updated_at"),
        "watchlist_updated_at": wl.get("updated_at"),
        "daily_file": daily_path.name if daily_path else None,
        "run_date": run_date,
        "search_base": daily.get("search_base") or wl.get("search_base"),
        "benchmark_new_sim2_max": daily.get("benchmark_new_sim2_max") or (wl.get("criteria") or {}).get("benchmark_new_sim2_max"),
        "criteria": wl.get("criteria"),
        "market_notes": wl.get("market_notes"),
        "sources_checked": wl.get("sources_checked"),
        "sources_not_checked": daily.get("sources_not_checked") or wl.get("sources_not_checked_or_blocked"),
        "run_notes": daily.get("notes"),
        "top_3": [t["id"] for t in top3],
        "counts": {"total": len(listings), "ranked": len(ranked_ids), "other": len(listings) - len(ranked_ids),
                   "by_grade": grade_counts},
        "diff": diff,
        "listings": listings,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    RUNS.write_text(json.dumps(runs, indent=2, ensure_ascii=False) + "\n")
    print(f"==> Golf irons: {len(listings)} listings ({len(ranked_ids)} ranked) from {out['daily_file']}; "
          f"grades {grade_counts}; diff vs {prev_date or 'none (baseline)'}: new {len(diff['new'])}, "
          f"price {len(diff['price_changes'])}, status {len(diff['status_changes'])}, dropped {len(diff['dropped'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
