# YouTube slide (TV kiosk "New on YouTube") + topics

One kiosk slide with about 9 of the newest YouTube uploads for Michael's topics, 3 x 3 thumbnails, each with topic,
how long ago it was posted, title, channel and date. Preview: `kiosk.html?slide=youtube`.

| What | Where |
| --- | --- |
| Topic list (edit this, or use the Photos & Topics tab) | `data/youtube/topics.json` |
| Video list the TV reads | `data/youtube/videos.json` |
| Fetcher (no API key) | `scripts/fetch_youtube.py` |
| Twice-daily refresh (GitHub Action, no Grok Bot usage) | `scripts/ci/youtube-refresh.yml` (staged; install as `.github/workflows/youtube-refresh.yml`, see below) |

## How videos are picked
- Each topic lists trusted channels (public RSS feeds/videos.xml?channel_id=...) and search words. Channel uploads come first; if a topic has too few, YouTube search (uploaded this week, then this month) fills it, and each search pick's upload date is read from its watch page. Topics added on the tab have no channels, so they use search only.
- Newest first, one per channel before repeating, no Shorts, no 0-view premieres, no gambling titles, nothing older than settings.max_age_days (14). settings.total (9) slots are split evenly across enabled topics; a topic with nothing recent is shown as "nothing recent" on the slide and its slots go to other topics. Thumbnails are checked (HTTP 200).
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

## Channels per topic and "New today" (added 2026-12-08)
- Each topic can name channels (a channel name, an @handle or a youtube.com channel link) next to its optional search words: on the
  Photos & Topics tab use the "Channel names" box when adding a topic, or "Edit channels" on an existing topic.
- A topic with channels is fetched from those channels' public RSS feeds **only** (no broad search). Search words are used only when
  a topic has no channels.
- Names/handles/links are resolved to YouTube channel ids by scripts/fetch_youtube.py when the list is built (a plain name must match a
  channel title exactly; nothing is guessed). The resolved id is saved back into data/youtube/topics.json. Names that can't be found are
  listed in videos.json "unresolved_channels" and shown on the tab as "not found on YouTube".
- videos.json records for every channel its latest upload and whether it posted a new video today (America/Los_Angeles calendar day)
  in "channels", plus new_today on each video. The TV slide marks today's videos with a red "New today" badge (worked out in the browser
  so it stays right as the day changes) and says how many channels posted today.
- Applying edits: the exported topic list/change set carries "channels" per topic; apply with  python3 scripts/photos.py apply FILE
  (channels without an id are resolved at the next build), then build + publish.
