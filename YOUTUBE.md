# YouTube slide (TV kiosk "New on YouTube") + topics

One kiosk slide with about 12 of the newest YouTube uploads for Michael's topics, 4 x 3 thumbnails, each with topic,
how long ago it was posted, title, channel and date. Preview: `kiosk.html?slide=youtube`.

| What | Where |
| --- | --- |
| Topic list (edit this, or use the Photos & Topics tab) | `data/youtube/topics.json` |
| Video list the TV reads | `data/youtube/videos.json` |
| Fetcher (no API key) | `scripts/fetch_youtube.py` |
| Twice-daily refresh (GitHub Action, no Grok Bot usage) | `scripts/ci/youtube-refresh.yml` (staged; install as `.github/workflows/youtube-refresh.yml`, see below) |

## How videos are picked
- Each topic lists trusted channels (public RSS feeds/videos.xml?channel_id=...) and search words. Channel uploads come first; if a topic has too few, YouTube search (uploaded this week, then this month) fills it, and each search pick's upload date is read from its watch page. Topics added on the tab have no channels, so they use search only.
- Newest first, one per channel before repeating, no Shorts, no 0-view premieres, no gambling titles, nothing older than settings.max_age_days (14). settings.total (12) slots are split evenly across enabled topics; a topic with nothing recent is shown as "nothing recent" on the slide and its slots go to other topics. Thumbnails are checked (HTTP 200).
- Real data only: if every feed fails, the last videos.json is kept.

## Refresh
- Every publish (`scripts/build_dist.sh` runs the fetcher; YOUTUBE_NO_FETCH=1 skips it).
- GitHub Action twice a day (6:15 AM / 6:15 PM Pacific), **once installed**: reads the published topics.json on gh-pages, writes and commits only data/youtube/videos.json to gh-pages. Uses free GitHub Actions minutes, not Grok Bot. Run it now from the repo's Actions tab ("Refresh YouTube kiosk list" -> Run workflow).
- Installing it: the box's GitHub login has no `workflow` permission, so GitHub refused the push of .github/workflows/youtube-refresh.yml (2026-12-08). Either add the file on github.com (Add file -> Create new file, path `.github/workflows/youtube-refresh.yml`, paste `scripts/ci/youtube-refresh.yml`), or run `gh auth refresh -h github.com -s workflow` (browser sign-in) and push it. Until then the list refreshes on each publish.
- Because the Action commits to gh-pages, **pull gh-pages before publishing** (`git -C /tmp/martin-gh-pages pull --ff-only`) so the normal push stays a fast-forward.
- The TV re-reads data every 15 min, so a refresh shows up without touching the TV.

## Changing topics
On the dashboard, **Photos & Topics** (`#/photos`, also `#/photos-topics`): add a topic (name + optional search words), turn one off, remove one, or reorder. Like photo edits, these are saved only in that browser; they reach the TV after the change set (Photos "Download change set" / changes.json, or "Copy topic list" / "Download topics.json" in the Topics section) is applied and published:

    python3 scripts/photos.py apply topic-changes.json     # or the photo changes.json; its "topics" is the full new list
    python3 scripts/photos.py topics                       # check
    scripts/build_dist.sh                                  # fetches videos for the new list; then commit + publish

Or just tell Grok Bot in chat which subjects to add or drop.
