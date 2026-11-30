# Marketplace — Golf Irons (MarketPlaceMaggie)

Golf Irons is the live part of `#/marketplace`. The car search stays paused (`config/marketplace.env`);
no car data is read or published. Golf Irons is independent of that switch.

- Sources (read-only): `/workspace/golf-irons/watchlist.json` and the newest `/workspace/golf-irons/daily-YYYY-MM-DD.json`.
- `scripts/ingest_golf_irons.py` writes `data/marketplace/golf-irons.json` (listings in Maggie's ranked order,
  top 3 with her reasons, grade counts, run notes, diff) and `data/marketplace/golf-irons-runs.json` (per-run snapshots).
- Diff on id + price + status against the snapshot of the most recent *earlier* run date
  (new, price changes, status changes, grade changes, dropped). Re-running on the same day is idempotent.
  The first run (2026-11-29) is the baseline.
- `scripts/build_dist.sh` runs the ingest automatically (non-fatal) and copies the JSON into dist.
- Nothing is invented: prices, shipping, grades and value notes are Maggie's. The only derived number is
  `$650 − total_est` for the benchmark chip. No photos unless Maggie's data has `photos`/`image_url`.

Daily update: `cd /workspace/martin-dashboard && git pull --ff-only && scripts/build_dist.sh`, restore
`data/weather/forecast.json` + `dist/data/weather/forecast.json` from HEAD, commit `data/marketplace/golf-irons*.json` + `dist/`,
push main, then publish dist to gh-pages.
