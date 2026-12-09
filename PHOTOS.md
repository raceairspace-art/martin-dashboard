# Photo library (TV kiosk + Photos & Topics tab)

Personal photos shown between the TV slides (`kiosk.html`) and managed on the **Photos & Topics** tab (`#/photos`, alias `#/photos-topics`; renamed from Photos on 2026-12-08). The same tab manages the YouTube topics for the kiosk's "New on YouTube" slide; see `YOUTUBE.md`.
The site is static and **public** (GitHub Pages): anything in `data/photos/` is world-readable.

## Paths
| What | Where |
| --- | --- |
| Originals (never published, never in git; may contain GPS) | `/workspace/martin-photo-originals/` |
| Optimized display images (long edge <= 1920, JPEG q82, no metadata) | `data/photos/img/<id>.jpg` |
| Thumbnails (480px, used by the Photos tab) | `data/photos/thumb/<id>.jpg` |
| Manifest read by the kiosk **and** the Photos tab | `data/photos/manifest.json` |
| Tool | `scripts/photos.py` |
| Published as | `https://raceairspace-art.github.io/martin-dashboard/data/photos/` (copied by `scripts/build_dist.sh`) |

Manifest entry: `{id, file, thumb, w, h, bytes, enabled, caption, added}`. `enabled:false` keeps a photo in the library but off the TV. `caption` is optional and shown on the TV when set (keep it neutral; no identity claims). The id is a hash of the source image, so re-adding the same photo is a no-op.

## Add photos sent from the phone
1. Save the received images into `/workspace/martin-photo-originals/`.
2. `python3 scripts/photos.py add /workspace/martin-photo-originals/NEW1.jpg ...` (or the whole folder). This bakes in EXIF orientation, strips all metadata incl. GPS, resizes, writes `img/` + `thumb/`, and updates `manifest.json`.
3. Check `python3 scripts/photos.py list`.
4. Pull main and gh-pages (`git -C /tmp/martin-gh-pages pull --ff-only`; a GitHub Action commits the YouTube list to gh-pages twice a day), run the full `scripts/build_dist.sh`, restore any unrelated sections the build rewrote, commit `data/photos/` + `dist/`, push main, publish gh-pages, verify live (cache-buster) and screenshot `kiosk.html?slide=photo&n=0` and `#/photos`.

## Hide / remove / reorder
- `python3 scripts/photos.py hide ID...` / `show ID...` (kept in library, toggles TV) / `remove ID...` (deletes files + entry).
- Order = order of `photos` in the manifest. The Photos tab exports a change set (`changes.json` + any added photos in `added/`); apply it with `python3 scripts/photos.py add <unzipped>/added` then `python3 scripts/photos.py apply <unzipped>/changes.json`, then rebuild and publish as in step 4. If changes.json has a `topics` list, `apply` also replaces `data/youtube/topics.json` with it (channels of existing topics are kept).

## What the Photos tab can and cannot do
- It reads the published manifest. Hide / show / remove / reorder and "Add photos" from a device are stored **only in that browser** (localStorage + IndexedDB). Nothing is written to the repo and there is no token on the site.
- The TV is a different browser, so **local changes never reach the TV** until published. "Download change set" (zip) / `changes.json` / "Copy list" give the exact additions and removals to hand over for publishing.

## Kiosk behavior
- Reads `data/photos/manifest.json` with the other data files (re-read every 15 min, page reload every 6 h), so a publish reaches the TV without a kiosk rebuild.
- Enabled photos are spread evenly between the content slides (never one block). With more photos than content slides, the set rotates each pass.
- Full photo is always shown (contain, never cropped) on a blurred copy of itself in the room theme. No enabled photos -> no photo slides.
- Preview a single photo: `kiosk.html?slide=photo&n=0`.
