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

Brand narrowing (2026-12-09, Michael's 2026-12-08 11:00 PM PT note): when the watchlist carries
show_on_golf_cards, ONLY candidates with show_on_golf_cards == true are published in "listings" (the
array every card, homepage and kiosk surface reads), ordered by scope_rank (daily brand_narrowing.in_scope_ranked).
Every other candidate stays tracked and is published, with its brand_scope / show_on_golf_cards flags, in
"hidden_listings", which no UI path renders. Source files are never modified. The daily top3/best_per_category
fields are the old overall ranking and are ignored in favor of brand_narrowing.top3_in_scope /
best_per_category_in_scope. The watchlist flag wins over the daily brand_narrowing lists when they disagree.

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
    # Also accept same-day follow-up runs such as daily-2026-12-10-target-models.json (newest mtime wins within a date).
    rx = re.compile(r"^daily-(\d{4}-\d{2}-\d{2})(?:-[a-z0-9-]+)?\.json$")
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
    fl = c.get("flags") or []
    fl = [fl] if isinstance(fl, str) else fl
    text = " ".join([*(str(f) for f in fl), str(c.get("notes") or ""),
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
    bn = daily.get("brand_narrowing") if isinstance(daily.get("brand_narrowing"), dict) else {}
    narrowing = any("show_on_golf_cards" in c for c in by_id.values())
    # Dec 11 file: in_scope_ranked rows carry "rank" instead of "scope_rank"; use it when scope_rank is absent.
    scope_rank_of = {r["id"]: (r.get("scope_rank") if r.get("scope_rank") is not None else r.get("rank")) for r in bn.get("in_scope_ranked") or [] if isinstance(r, dict) and r.get("id")}
    for i, c in by_id.items():
        if c.get("scope_rank") is not None:
            scope_rank_of[i] = c["scope_rank"]
    # Shown listings that Maggie did not rank (e.g. Facebook sweep finds added after the ranking): no rank is
    # invented. They are listed after the ranked ones, in the order her daily file gives them
    # (any <key>.new_target_listings list, e.g. facebook_sweep_2026_12_10), then watchlist order.
    sweep_order = []
    for k, v in daily.items():
        if isinstance(v, dict) and isinstance(v.get("new_target_listings"), list):
            sweep_order += [x for x in v["new_target_listings"] if isinstance(x, str)]
    wl_pos = {i: n for n, i in enumerate(by_id)}
    if narrowing:
        top_src = bn.get("top3_in_scope") or []
        top_ids = [t["id"] for t in top_src if isinstance(t, dict) and t.get("id") in by_id and by_id[t["id"]].get("show_on_golf_cards")]
    else:
        top_ids = [t["id"] for t in daily.get("top3") or [] if isinstance(t, dict) and t.get("id") in by_id]

    listings = []
    used_photos = set()
    for i, c in by_id.items():
        item = dict(c)
        local = c.get("photo_local_path") or next((x for x in (c.get("photos") or []) if isinstance(x, str) and x.startswith("/")), None)
        hosted = host_photo(local) if (not narrowing or c.get("show_on_golf_cards")) else None
        if hosted:
            used_photos.add(Path(local).name)
        item["photos"] = [hosted] if hosted else []
        item.pop("photo_local_path", None)
        item["rank"] = rank_of.get(i, c.get("rank"))
        item["ranked"] = i in rank_of
        # Target-model run (2026-12-10): Maggie splits woods/hybrids into target_model 3-wood / 5-wood.
        # target_model is a category (putter/3-wood/...) in the Dec 10 file but a model name (Spider EX, FlexTech Carry) in the Dec 11 file.
        tm = c.get("target_model")
        base_cat = "woods/hybrids" if c.get("category") == "3-wood" else c.get("category")
        if tm in ("driver", "putter", "bag", "3-wood", "5-wood"):
            item["display_category"] = tm
        elif base_cat == "woods/hybrids":
            item["display_category"] = "3-wood" if c.get("category") == "3-wood" or "3-wood" in str(tm or "").lower() or "3 wood" in str(c.get("title") or "").lower() else "woods/hybrids"
        else:
            item["display_category"] = base_cat
        item["model_label"] = tm
        if narrowing:
            item["show_on_golf_cards"] = bool(c.get("show_on_golf_cards"))
            item["overall_rank"] = item["rank"]
            if item["show_on_golf_cards"] and scope_rank_of.get(i) is not None:
                item["scope_rank"] = scope_rank_of[i]
                item["rank"] = scope_rank_of[i]
                item["ranked"] = True
            elif not item["show_on_golf_cards"]:
                item["ranked"] = False
            else:
                # shown but not in Maggie's ranking: rank stays None
                item["ranked"] = False
                item["rank"] = None
                item["unranked_order"] = sweep_order.index(i) if i in sweep_order else len(sweep_order) + wl_pos[i]
                item["placement_note"] = ("Not ranked by Maggie. Shown after the ranked listings, in the order of her daily file's "
                                          "new_target_listings" if i in sweep_order else
                                          "Not ranked by Maggie. Shown after the ranked listings, in watchlist order")
        item["top_rank"] = (top_ids.index(i) + 1) if i in top_ids else None
        if item["ranked"]:
            item["bucket"] = "ranked"
        elif narrowing and item.get("show_on_golf_cards"):
            item["bucket"] = "unranked"
        elif i in screened_ids:
            item["bucket"] = "screened"
        else:
            item["bucket"] = "other"
        listings.append(item)
    if PHOTO_DIR.is_dir():
        for f in PHOTO_DIR.iterdir():
            if f.is_file() and f.name not in used_photos:
                f.unlink()
    listings.sort(key=lambda x: (0 if x["ranked"] else 1, x["rank"] if x["rank"] is not None else 10**6,
                                 x.get("unranked_order", 10**6),
                                 x["overall_rank"] if x.get("overall_rank") is not None else 10**6))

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
    hidden = []
    if narrowing:
        hidden = [dict(x) for x in listings if not x["show_on_golf_cards"]]
        listings = [x for x in listings if x["show_on_golf_cards"]]
        for x in hidden:
            x["was_ranked_overall"] = x["id"] in rank_of
            x["overall_bucket"] = x["bucket"]
            x["ranked"] = False
            x["rank"] = None
            x["top_rank"] = None
            x["bucket"] = "hidden"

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
    # Maggie's overall (pre-narrowing) figures are checked against shown + hidden, never shown alone.
    everyone = listings + hidden
    overall_ranked = [x for x in everyone if x["ranked"] or x.get("was_ranked_overall")]
    overall_screened = [x for x in everyone if (x.get("overall_bucket") or x["bucket"]) == "screened"]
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
        "unranked_shown": sum(1 for x in listings if x["bucket"] == "unranked"),
        "by_category_shown": count(listings, "display_category"),
        "hidden": len(hidden),
        "show_on_golf_cards": len(listings),
        "by_brand_scope": count(snapshot_all, "brand_scope") if narrowing else None,
        "by_category_ranked": count(ranked, "display_category"),
        "by_category_ranked_source_category": count(ranked, "category"),
        "grades_ranked": count(ranked, "grade"),
        "grades_screened": count([x for x in listings if x["bucket"] == "screened"], "grade"),
        "category_shown": count(listings, "category"),
        "with_photo_shown": sum(1 for x in listings if x.get("photos")),
        "without_photo_shown": [x["id"] for x in listings if not x.get("photos")],
    }
    m = daily.get("counts") or {}
    check = {}
    ours_overall = {"total_tracked": len(snapshot_all), "ranked": len(overall_ranked),
                    "by_category_ranked": count(overall_ranked, "category"), "grades_ranked": count(overall_ranked, "grade")}
    ours["overall_pre_narrowing"] = ours_overall
    for k in ("total_tracked", "ranked"):
        if k in m:
            check[k] = {"maggie": m[k], "ours": ours_overall[k], "match": m[k] == ours_overall[k]}
    if "avoid_or_screened" in m:
        n_scr = len(overall_screened) + len(linked_ids)
        check["avoid_or_screened"] = {"maggie": m["avoid_or_screened"], "ours": n_scr,
                                      "match": m["avoid_or_screened"] == n_scr,
                                      "note": f"{len(overall_screened)} screened + {len(linked_ids)} folded duplicates (shown + hidden)"}
    for k in ("by_category_ranked", "grades_ranked"):
        if k in m:
            mm = {a: b for a, b in m[k].items() if b}
            ours_k = ours_overall[k]
            if k == "by_category_ranked" and mm != ours_k and mm == {a: b for a, b in count([x for x in overall_ranked], "display_category").items() if b}:
                ours_k = count(overall_ranked, "display_category")
            check[k] = {"maggie": m[k], "ours": ours_k, "match": mm == ours_k}
    if narrowing:
        bc = bn.get("counts") or {}
        if "tracked" in bc:
            check["brand_tracked"] = {"maggie": bc["tracked"], "ours": len(snapshot_all), "match": bc["tracked"] == len(snapshot_all)}
        if "show_on_golf_cards" in bc:
            n_rk = sum(1 for x in listings if x["bucket"] == "ranked")
            check["brand_show_on_golf_cards"] = {"maggie": bc["show_on_golf_cards"], "ours": n_rk, "match": bc["show_on_golf_cards"] == n_rk,
                                                  "note": f"{n_rk} ranked shown; {len(listings) - n_rk} more shown but not in her ranking (listed after the ranked ones)"}
        if bc.get("by_brand_scope"):
            check["brand_by_brand_scope"] = {"maggie": bc["by_brand_scope"], "ours": ours["by_brand_scope"], "match": bc["by_brand_scope"] == ours["by_brand_scope"]}
        ir_ids = [r["id"] for r in sorted((r for r in bn.get("in_scope_ranked") or [] if isinstance(r, dict)), key=lambda r: r.get("scope_rank") or 10**6)]
        check["in_scope_ranked_order"] = {"maggie": len(ir_ids), "ours": len(listings), "match": ir_ids == [x["id"] for x in listings if x["bucket"] == "ranked"]}
    if daily.get("new_ids") is not None and diff["baseline"]:
        check["new"] = {"maggie": len(daily["new_ids"]), "ours": len(curr), "match": len(daily["new_ids"]) == len(curr)}

    shown_ids = {x["id"] for x in listings}
    if narrowing:
        bp = bn.get("best_per_category_in_scope") or {}
        best_per_category = {k: (v.get("id") if isinstance(v, dict) else v) for k, v in bp.items()}
        best_per_category = {k: v for k, v in best_per_category.items() if v in shown_ids}
    else:
        best_per_category = {k: (v.get("id") if isinstance(v, dict) else v) for k, v in (daily.get("best_per_category") or {}).items()}
    # Maggie sometimes writes the run notes as one plain string (2026-12-24). The golf page maps over a list,
    # so wrap a string as a one-item list; text unchanged.
    out = {
        "updated_at": run_at, "run_date": daily.get("date"), "daily_file": daily_path.name if daily_path else None,
        "source_file": str(wl_path), "search_base": wl.get("search_base"),
        "purchased_irons": (wl.get("criteria") or {}).get("purchased_irons"),
        "criteria": wl.get("criteria"), "market_notes": wl.get("market_notes"),
        "sources_checked": daily.get("sources_checked") or wl.get("sources_checked"),
        "sources_not_checked": daily.get("sources_not_checked") or wl.get("sources_not_checked_or_blocked"),
        "run_notes": ([daily.get("notes")] if isinstance(daily.get("notes"), str) else daily.get("notes")), "carried_from_golf_irons": daily.get("carried_from_golf_irons"),
        "best_per_category": best_per_category,
        "brand_narrowing": ({"rule": bn.get("rule"), "applied_at": bn.get("applied_at"), "counts": bn.get("counts"),
                             "no_taylormade_bag": bn.get("no_taylormade_bag"), "shown": len(listings), "hidden": len(hidden),
                             "local_note": bn.get("local_note"),
                             "target_models": bool((isinstance(bn.get("rule"), dict) and "Spider" in str(bn["rule"].get("putters") or ""))
                                                 or "Spider" in str(((wl.get("criteria") or {}).get("target_models_2026_12_10") or {}).get("putters") or "")),
                             "tracked_total": len(snapshot_all)}
                            if narrowing else None),
        "top_3": top_ids, "maggie_counts": m, "counts": ours, "maggie_check": check, "diff": diff,
        "listings": listings,
        # Tracked but NOT shown on any card, homepage pick or kiosk slide (brand narrowing). Kept with their flags.
        "hidden_listings": hidden,
    }
    # Maggie sometimes stores a single flag as a plain string (2026-12-19: five new 2nd Swing
    # listings). The golf cards expect a list, so wrap a string flag as a one-item list; text unchanged.
    wrapped = []
    for lst in (listings, hidden):
        for c in lst:
            if isinstance(c.get("flags"), str):
                c["flags"] = [c["flags"]]
                wrapped.append(c.get("id"))
    if wrapped:
        print(f"golf-companions: wrapped string flags as a list for {len(wrapped)} listing(s): {wrapped}")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    RUNS.write_text(json.dumps(runs, indent=2, ensure_ascii=False) + "\n")
    print(f"==> Golf companions: {ours['shown']} shown ({ours['ranked']} ranked, {ours['screened_shown']} screened, "
          f"{ours['folded']} folded dups, {ours['hidden']} hidden by brand rule) from {out['daily_file']}; ranked by category {ours['by_category_ranked']}; "
          f"ranked grades {ours['grades_ranked']}; {'first run (baseline)' if diff['baseline'] else 'diff vs ' + str(prev_at)}")
    for k, v in check.items():
        print(f"    check {k}: maggie {v['maggie']} / ours {v['ours']} -> {'MATCH' if v['match'] else 'DIFF'}{' (' + v['note'] + ')' if v.get('note') else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
