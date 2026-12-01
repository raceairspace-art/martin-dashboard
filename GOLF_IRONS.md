# Marketplace — Golf Irons (MarketPlaceMaggie)

Golf Irons is the live part of `#/marketplace`. The car search stays paused (`config/marketplace.env`);
no car data is read or published. Golf Irons is independent of that switch.

- Sources (read-only): `/workspace/golf-irons/watchlist.json` and the newest `/workspace/golf-irons/daily-YYYY-MM-DD.json`.
- `scripts/ingest_golf_irons.py` writes `data/marketplace/golf-irons.json` (listings in Maggie's ranked order,
  top 3 with her reasons, grade counts, run notes, diff) and `data/marketplace/golf-irons-runs.json` (per-run snapshots).
- Diff on id + price + status against the snapshot of the most recent *earlier* run (keyed by the daily
  file's `run_at`): new, price changes, status changes, grade changes, dropped. Rebuilding the same run is
  idempotent; a same-date rerun by Maggie (new `run_at`) diffs against the earlier run that day; the next
  day's run diffs against the last run of the previous day. The first run (2026-11-29 10:05 PM PT) is the baseline.
- Cross-listings: a row with Maggie's `duplicate_of: <id>` is folded into that primary as `linked_listings`
  (the card shows "Same set also listed on …") and is not shown or counted separately.
- `scripts/build_dist.sh` runs the ingest automatically (non-fatal) and copies the JSON into dist.
- Nothing is invented: prices, shipping, grades and value notes are Maggie's. The only derived number is
  `$650 − total_est` for the benchmark chip. No photos unless Maggie's data has `photos`/`image_url`.

Daily update: `cd /workspace/martin-dashboard && git pull --ff-only && scripts/build_dist.sh`, restore
`data/weather/forecast.json` + `dist/data/weather/forecast.json` from HEAD, commit `data/marketplace/golf-irons*.json` + `dist/`,
push main, then publish dist to gh-pages.
- Sold/removed (`status` sold / removed / sold_or_removed): shown in a collapsed "Sold / removed" group, counted in the
  diff as `removed`, excluded from the listing and grade counts.
- The ingest cross-checks its diff against Maggie's `new_ids` / `changed_ids` (per field) / `removed_ids` /
  `status_normalized` and prints MATCH or MISMATCH; it never forces a match. Field changes we don't diff (e.g. `hand`)
  are listed as info only.
- 2026-12-01: the stored Nov 30 snapshot was relabeled from 08:45 to 08:14 PT (Maggie's corrected run_at); contents unchanged.
