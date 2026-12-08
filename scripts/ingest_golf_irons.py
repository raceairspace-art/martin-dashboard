#!/usr/bin/env python3
"""Golf Irons (MarketPlaceMaggie) -> data/marketplace/golf-irons.json.

Reads (read-only, never modified):
  /workspace/golf-irons/watchlist.json            persistent watchlist (stable ids, price_history, grade, status)
  /workspace/golf-irons/daily-YYYY-MM-DD.json     newest daily run (ranked_best order, top_3 reasons)

Writes:
  data/marketplace/golf-irons.json                what the SPA renders (listings + diff + run meta)
  data/marketplace/golf-irons-runs.json           per-run snapshots (id -> price/total/status/grade)

Diff (id + price + status): each daily run is snapshotted by its run_at timestamp. The current run is
compared with the most recent EARLIER run_at, so re-running the ingest/build for the same run is idempotent,
a same-date rerun by Maggie (new run_at) diffs against the earlier run that day, and the next day's run
diffs against the last run of the previous day.
  new            id not present in the previous run
  price_changes  ask_price or total_est changed
  status_changes status changed (e.g. active -> sold / removed / out_of_stock)
  grade_changes  grade changed (informational)
  removed        status moved to sold / removed / sold_or_removed (kept in a collapsed "Sold / removed" group,
                 excluded from the listing and grade counts)
  dropped        id was in the previous run but is gone from the watchlist (treated as removed)
The first run has no baseline: everything counts as new and is flagged baseline=true.

Cross-listings: a row with `duplicate_of: <id>` (Maggie's field; `also_listed_as` is the reverse link) is
folded into that primary listing as `linked_listings` and not shown or counted separately.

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
REMOVED_STATUSES = {"sold", "removed", "sold_or_removed"}
GRADES = ["EXCEPTIONAL", "STRONG", "FAIR", "WEAK", "AVOID"]

FIELDS = [
    "id", "first_seen", "last_seen", "status", "grade", "model", "year", "condition", "shafts",
    "flex", "included_clubs", "n_clubs", "hand", "ask_price", "shipping", "total_est", "currency",
    "url", "link_verified", "seller_type", "location", "distance_mi", "source",
    "value_vs_sim2_max_650", "flags", "price_history", "notes", "rank_exclude",
    "prior_price", "avoid_reason", "also_listed_as", "duplicate_of", "pending",
    "complete_set", "complete_set_clubs", "complete_set_bag",  # Maggie's complete-set flag, shown as given (no scoring here)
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


def run_key(ts) -> datetime:
    try:
        d = datetime.fromisoformat(str(ts))
    except ValueError:
        d = datetime.fromisoformat(str(ts)[:10])
    if d.tzinfo is None:
        from zoneinfo import ZoneInfo
        d = d.replace(tzinfo=ZoneInfo("America/Los_Angeles"))
    return d


def migrate_runs(runs: dict) -> dict:
    """Old format: runs[YYYY-MM-DD] = {id: snap}. New: runs[run_at] = {"date":..., "listings": {...}}."""
    prior_out = load(OUT) if OUT.is_file() else {}
    fixed = {}
    for k, v in (runs.get("runs") or {}).items():
        if isinstance(v, dict) and "listings" in v:
            fixed[k] = v
            continue
        at = prior_out.get("updated_at") if prior_out.get("run_date") == k and prior_out.get("updated_at") else f"{k}T00:00:00-08:00"
        fixed[at] = {"date": k, "listings": v}
    return {"runs": fixed}


def is_unconfirmed_dup(c: dict) -> bool:
    flags = c.get("flags") or []
    flags_l = " ".join(flags).lower() if isinstance(flags, list) else str(flags).lower()
    text = " ".join([flags_l, str(c.get("notes") or ""), str(c.get("avoid_reason") or "")]).lower()
    if any(
        t in text
        for t in (
            "not confirmed",
            "unconfirmed",
            "may be the same",
            "seller names differ",
            "seller display names differ",
            "cross-post not confirmed",
        )
    ):
        return True
    # "likely" only counts on a duplicate/cross-list flag, not in general notes
    dup_flags = [
        str(f).lower()
        for f in (flags if isinstance(flags, list) else [flags])
        if any(k in str(f).lower() for k in ("duplicate", "cross-list", "cross-post"))
    ]
    return any("(likely" in f or "likely;" in f or "likely cross" in f or "likely dup" in f for f in dup_flags)


def snap(c: dict) -> dict:
    return {k: c.get(k) for k in ("ask_price", "total_est", "status", "grade", "model", "duplicate_of")}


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
    # The persistent watchlist is the source of truth for listing fields; daily rows only fill in
    # fields (or ids) the watchlist lacks. The daily file supplies ranking order and top-3 reasons.
    for row in (daily.get("ranked_best") or []) + (daily.get("avoid_or_oos") or []):
        if isinstance(row, dict) and row.get("id"):
            by_id[row["id"]] = {**row, **by_id.get(row["id"], {})}

    avoid_ids = {r["id"] for r in daily.get("avoid_or_oos") or [] if isinstance(r, dict) and r.get("id")}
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

    # ---- fold cross-listings (Maggie's duplicate_of) into their primary ----
    ids_present = {x["id"] for x in listings}
    linked = []
    for it in listings:
        primary = it.get("duplicate_of")
        if primary and primary in ids_present and primary != it["id"]:
            # A sold/removed cross-listing is kept in the sold group, not live-linked on the primary.
            if str(it.get("status") or "") in REMOVED_STATUSES:
                continue
            linked.append(it)
    linked_ids = {x["id"] for x in linked}
    for it in listings:
        for dup in linked:
            if dup["duplicate_of"] == it["id"]:
                rec = {k: dup.get(k) for k in ("id", "source", "url", "link_verified", "ask_price", "location",
                                               "seller_type", "status", "grade")}
                rec["unconfirmed"] = is_unconfirmed_dup(dup)
                it.setdefault("linked_listings", []).append(rec)
    # Keep folded rows in the run snapshot so they are not treated as removed, then hide them on the page.
    all_for_snap = listings
    listings = [x for x in listings if x["id"] not in linked_ids]
    for it in listings:
        if it.get("pending") is True:
            it["pending_reason"] = next(
                (f for f in (it.get("flags") or []) if "pending" in str(f).lower()),
                None,
            )
    for it in listings:
        if str(it.get("status") or "") in REMOVED_STATUSES:
            it["bucket"] = "removed"
        else:
            it["bucket"] = "ranked" if it["ranked"] else ("avoid" if it["id"] in avoid_ids else "other")

    # ---- diff vs previous run snapshot ----
    runs = migrate_runs(load(RUNS)) if RUNS.is_file() else {"runs": {}}
    run_at = daily.get("run_at") or wl.get("updated_at") or f"{run_date}T00:00:00-08:00"
    me = run_key(run_at)
    earlier = sorted((k for k in runs["runs"] if run_key(k) < me), key=run_key)
    prev_date = earlier[-1] if earlier else None
    prev_meta = runs["runs"][prev_date] if prev_date else {}
    prev = prev_meta.get("listings") or {}
    prev_shown = set(prev_meta.get("shown") or [])
    if prev_date and not prev_shown and OUT.is_file():
        prior_out = load(OUT)
        if prior_out.get("updated_at") == prev_date or (prior_out.get("diff") or {}).get("run") == prev_date:
            prev_shown = {
                c["id"] for c in prior_out.get("listings") or []
                if isinstance(c, dict) and c.get("id") and c.get("bucket") != "removed"
            }
    if prev_date and not prev_shown:
        prev_shown = {i for i, row in prev.items() if not row.get("duplicate_of")}
    curr = {c["id"]: snap(c) for c in all_for_snap}

    diff = {"baseline": prev_date is None, "prev_run": prev_date, "run": run_at, "run_date": run_date,
            "linked_cross_listings": [[x["duplicate_of"], x["id"]] for x in linked],
            "new": [], "price_changes": [], "status_changes": [], "grade_changes": [], "removed": [], "dropped": [],
            "folded": []}
    for i, s in curr.items():
        p = prev.get(i)
        if p is None:
            diff["new"].append({"id": i, "model": s["model"], "ask_price": s["ask_price"], "grade": s["grade"]})
            continue
        if p.get("ask_price") != s["ask_price"] or p.get("total_est") != s["total_est"]:
            diff["price_changes"].append({"id": i, "model": s["model"], "from": p.get("ask_price"), "to": s["ask_price"],
                                          "total_from": p.get("total_est"), "total_to": s["total_est"]})
        if p.get("status") != s["status"]:
            if s["status"] in REMOVED_STATUSES and p.get("status") not in REMOVED_STATUSES:
                diff["removed"].append({"id": i, "model": s["model"], "from": p.get("status"), "to": s["status"],
                                        "last_price": s["ask_price"]})
            else:
                diff["status_changes"].append({"id": i, "model": s["model"], "from": p.get("status"), "to": s["status"]})
        if p.get("grade") != s["grade"]:
            diff["grade_changes"].append({"id": i, "model": s["model"], "from": p.get("grade"), "to": s["grade"]})
    for i, p in prev.items():
        if i not in curr:
            diff["dropped"].append({"id": i, "model": p.get("model"), "last_price": p.get("ask_price"), "last_status": p.get("status")})
    # Folded ids stay on the watchlist: never count them as new or removed. Previously shown
    # listings that are now duplicate_of another id are recorded as folded-into-duplicate.
    for x in linked:
        rec = {"id": x["id"], "model": x.get("model"), "ask_price": x.get("ask_price"),
               "into": x["duplicate_of"], "unconfirmed": is_unconfirmed_dup(x),
               "was_shown": x["id"] in prev_shown}
        if rec["was_shown"]:
            diff["folded"].append(rec)
    diff["new"] = [e for e in diff["new"] if e["id"] not in linked_ids]
    diff["dropped"] = [e for e in diff["dropped"] if e["id"] not in linked_ids]
    change_by_id = {}
    for key in ("new", "price_changes", "status_changes", "grade_changes", "removed"):
        for e in diff[key]:
            change_by_id.setdefault(e["id"], []).append(key)
    for it in listings:
        it["changes"] = [] if diff["baseline"] else change_by_id.get(it["id"], [])

    # Annotate status changes with Maggie's reason when she gives one (daily status_normalized).
    why = {e.get("id"): e.get("why") for e in daily.get("status_normalized") or [] if isinstance(e, dict)}
    for e in diff["status_changes"]:
        if why.get(e["id"]):
            e["why"] = why[e["id"]]

    # Cross-check against the counts Maggie reports in the daily file (never forced to match).
    check = {}
    if not diff["baseline"] and any(k in daily for k in ("new_ids", "changed_ids", "removed_ids", "status_normalized")):
        folded = linked_ids
        m_new = {i for i in (daily.get("new_ids") or []) if isinstance(i, str)} - folded
        ch = [e for e in daily.get("changed_ids") or [] if isinstance(e, dict)]
        has_field = any("field" in e for e in ch)
        m_removed = {(e.get("id") if isinstance(e, dict) else e) for e in daily.get("removed_ids") or []}
        if has_field:
            m_price = {e["id"] for e in ch if e.get("field") in ("ask_price", "total_est")}
            m_status = {e["id"] for e in ch if e.get("field") == "status"} - m_removed
            m_grade = {e["id"] for e in ch if e.get("field") == "grade"}
            other = sorted({f"{e['id']}:{e.get('field')}" for e in ch
                            if e.get("field") not in ("ask_price", "total_est", "status", "grade")})
        else:
            m_price = {e.get("id") for e in ch}
            m_status, m_grade, other = set(), None, []
        m_status |= {e.get("id") for e in daily.get("status_normalized") or [] if isinstance(e, dict)}
        o_new = {e["id"] for e in diff["new"]}
        o_price = {e["id"] for e in diff["price_changes"]}
        o_removed = {e["id"] for e in diff["removed"]} | {e["id"] for e in diff["dropped"]}
        o_status = {e["id"] for e in diff["status_changes"]}
        o_grade = {e["id"] for e in diff["grade_changes"]}
        rows = [("new", m_new, o_new), ("price_changed", m_price, o_price),
                ("status_changed", m_status, o_status), ("removed", m_removed, o_removed)]
        if m_grade is not None:
            rows.append(("grade_changed", m_grade, o_grade))
        for name, a_, b_ in rows:
            check[name] = {"maggie": len(a_), "ours": len(b_), "match": a_ == b_,
                           "only_maggie": sorted(a_ - b_), "only_ours": sorted(b_ - a_)}
        if other:
            check["other_fields_not_diffed"] = {"maggie": len(other), "ours": None, "match": None,
                                                "only_maggie": other, "only_ours": []}
    diff["maggie_check"] = check

    runs["runs"][run_at] = {"date": run_date, "listings": curr, "shown": [c["id"] for c in listings]}
    for d in sorted(runs["runs"], key=run_key)[:-KEEP_RUNS]:
        del runs["runs"][d]

    shown = [x for x in listings if x["bucket"] != "removed"]
    grade_counts = {g: sum(1 for x in shown if x.get("grade") == g) for g in GRADES}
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
        "counts": {"total": len(shown), "removed": sum(1 for x in listings if x["bucket"] == "removed"), "ranked": sum(1 for x in listings if x["bucket"] == "ranked"),
                   "other": sum(1 for x in listings if x["bucket"] == "other"),
                   "avoid": sum(1 for x in listings if x["bucket"] == "avoid"),
                   "linked_cross_listings": len(linked), "source_rows": len(by_id),
                   "by_grade": grade_counts},
        "diff": diff,
        "listings": listings,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    RUNS.write_text(json.dumps(runs, indent=2, ensure_ascii=False) + "\n")
    print(f"==> Golf irons: {len(shown)} listings shown (+{len(listings) - len(shown)} sold/removed) ({len(ranked_ids)} ranked) from {out['daily_file']}; "
          f"grades {grade_counts}; diff vs {prev_date or 'none (baseline)'}: new {len(diff['new'])}, "
          f"price {len(diff['price_changes'])}, status {len(diff['status_changes'])}, grade {len(diff['grade_changes'])}, removed {len(diff['removed'])}, dropped {len(diff['dropped'])}, folded {len(diff['folded'])}; "
          f"cross-listings folded: {diff['linked_cross_listings']}")
    for k, v in (diff.get("maggie_check") or {}).items():
        print(f"    check {k}: maggie {v['maggie']} / ours {v['ours']} -> {'info only (not diffed): ' + str(v['only_maggie']) if v['match'] is None else ('MATCH' if v['match'] else 'MISMATCH ' + str(v['only_maggie']) + ' vs ' + str(v['only_ours']))}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
