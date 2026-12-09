# YouTube slide (TV kiosk "New on YouTube") + channel list

A plain **list of YouTube channels to watch** (no topics, no search words). The kiosk slide shows the 9 newest uploads from those
channels (3 x 3), marks videos posted today with a red **New today** pill, and counts how many listed channels posted today.
Preview: `kiosk.html?slide=youtube`.

| What | Where |
| --- | --- |
| Channel list (edit on the Photos & Channels tab, or edit this file) | `data/youtube/channels.json` |
| Video list + per-channel status the TV reads | `data/youtube/videos.json` |
| Fetcher (public channel RSS, no API key) | `scripts/fetch_youtube.py` |
| Optional twice-daily refresh Action (NOT installed; no Grok Bot usage) | `scripts/ci/youtube-refresh.yml` |

## How the list is read
- For each channel the public feed `feeds/videos.xml?channel_id=...` is read. Nothing is searched by topic and a channel's uploads are not filtered by keywords: its newest real upload counts.
- Shorts are skipped (a channel's latest normal upload is what counts); a channel whose feed is only Shorts uses its newest Shorts. 0-view premieres, gambling titles and uploads older than `settings.max_age_days` (14) are not shown.
- Slide: each channel's newest upload, newest first (so today's uploads lead), up to `settings.total` (9); free slots get more uploads from the same channels. The "N of M channels posted today" count covers every listed channel, not just the 9 shown.
- "Today" = the current calendar day in America/Los_Angeles; the TV works it out itself when the slide opens.
- `videos.json` records for every channel its latest upload (title, time, link) and whether it posted today, plus any channel names that could not be found (`unresolved_channels`). Nothing is invented; thumbnails are checked (HTTP 200).

## Managing channels (Photos & Channels, `#/photos`, also `#/photos-channels`)
Add a channel by name, @handle or link, or remove one. Each row shows the channel's latest video and "New today". Like photo edits, changes are saved only in that browser until exported ("Copy channel list" / "Download channels.json", or inside the Photos change set) and applied:

    python3 scripts/photos.py apply channel-changes.json    # its "channels" is the full new list
    python3 scripts/photos.py channels                      # check
    scripts/build_dist.sh                                   # looks up new names, fetches videos; then commit + publish

A name/handle/link without an id is looked up on YouTube's channel lookup (a plain name must match a channel title exactly; nothing is guessed) when built; the id is then saved into `channels.json`. Names not found are reported on the page. Or tell Grok Bot in chat which channels to add or drop.

## Refresh
- On every publish (`scripts/build_dist.sh` runs the fetcher; `YOUTUBE_NO_FETCH=1` skips it). **Until the Action below is installed the list only updates when the dashboard is published.**
- Optional: `scripts/ci/youtube-refresh.yml` refreshes the list on GitHub twice a day (6:15 AM / 6:15 PM Pacific) with no Grok Bot usage, committing only `data/youtube/videos.json` to gh-pages. It is not installed: the box's GitHub login lacks the `workflow` permission, so install it by adding it on github.com as `.github/workflows/youtube-refresh.yml` (or `gh auth refresh -h github.com -s workflow`). If installed, pull gh-pages (`git -C /tmp/martin-gh-pages pull --ff-only`) before publishing.
- The TV re-reads data every 15 minutes.
