#!/usr/bin/env python3
"""YouTube slide for the TV kiosk: data/youtube/channels.json -> data/youtube/videos.json.

A plain list of channels to watch. No topic words, no searching YouTube for videos, no keyword filtering of a channel's uploads.
For every listed channel the public channel RSS feed (https://www.youtube.com/feeds/videos.xml?channel_id=...) is read (no API key).
Runs at publish time from scripts/build_dist.sh (and from the optional GitHub Action in scripts/ci), never from a Grok Bot routine.

channels.json: {"settings": {"total": 9, "max_age_days": 14}, "channels": [{"name": ..., "id": "UC..."}]}
  A channel typed without an id (a name, @handle, youtube.com channel link or UC id) is looked up here (YouTube's channel lookup, not a
  video search) and the id is saved back into channels.json when run from the repo. A plain name must match a channel title exactly;
  a name that cannot be resolved is listed in "unresolved_channels" and never guessed.

videos.json records, for every channel, its newest normal upload and whether it posted a new video today (America/Los_Angeles
calendar day), plus the 9 videos shown on the slide: each channel's newest upload first (newest overall first, so today's
uploads lead), then further uploads from the same channels if there are free slots. Shorts are skipped (so a channel's latest
normal upload is what counts) unless every upload in a channel's feed is a Short (then its newest Shorts are used), as are 0-view premieres and gambling titles; uploads older than max_age_days are not put on the slide (but the channel's latest is still recorded). Every item is real:
id, title, channel and date come from YouTube this run and each thumbnail URL is checked (HTTP 200).

  python3 scripts/fetch_youtube.py                        # refresh data/youtube/videos.json
  YOUTUBE_NO_FETCH=1 python3 scripts/fetch_youtube.py     # skip (keep last file)
  YOUTUBE_CHANNELS=... YOUTUBE_OUT=...                    # other paths (used by the GitHub Action)
"""
import json, os, re, urllib.request, urllib.parse, urllib.error
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "data" / "youtube"
CHANNELS = Path(os.environ.get("YOUTUBE_CHANNELS") or DIR / "channels.json")
OUT = Path(os.environ.get("YOUTUBE_OUT") or DIR / "videos.json")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", "Accept-Language": "en-US,en;q=0.9"}
LA = ZoneInfo("America/Los_Angeles")
NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015", "m": "http://search.yahoo.com/mrss/"}
BLOCK = re.compile(r"casino|gambl|betting|sportsbook|poker|slot machine|\bslots\b|blackjack|roulette|parlay|lottery|giveaway", re.I)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
_nr = urllib.request.build_opener(NoRedirect)

def get(url, timeout=20):
    # YouTube answers 503/429 when asked too fast: retry with a growing pause before giving up on a channel.
    import time, random
    for n in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or n == 4: raise
        except (urllib.error.URLError, TimeoutError):
            if n == 4: raise
        time.sleep(3 * (n + 1) + random.random() * 2)

def status(url, opener=None):
    try:
        req = urllib.request.Request(url, headers=UA, method="HEAD")
        with (opener or urllib.request.build_opener()).open(req, timeout=15) as r: return r.status
    except urllib.error.HTTPError as e: return e.code
    except Exception: return 0

def is_short(vid):
    return status("https://www.youtube.com/shorts/" + vid, _nr) == 200

def parse(ts):
    try:
        d = datetime.fromisoformat((ts or "").replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except Exception: return None

def channel_feed(ch):
    root = ET.fromstring(get("https://www.youtube.com/feeds/videos.xml?channel_id=" + urllib.parse.quote(ch["id"])))
    out = []
    for e in root.findall("a:entry", NS):
        g = e.find("m:group", NS)
        st = g.find("m:community/m:statistics", NS) if g is not None else None
        th = g.find("m:thumbnail", NS) if g is not None else None
        out.append({"id": e.findtext("yt:videoId", "", NS), "title": e.findtext("a:title", "", NS).strip(),
                    "channel": e.findtext("a:author/a:name", "", NS) or ch.get("name"), "channel_id": ch["id"],
                    "published": e.findtext("a:published", "", NS), "views": int(st.get("views", 0)) if st is not None else None,
                    "thumb": th.get("url") if th is not None else None})
    return out

# ---------- channel lookup (name / @handle / link -> channel id); this is not a video search ----------
def walk(o, key):
    if isinstance(o, dict):
        if key in o: yield o[key]
        for v in o.values(): yield from walk(v, key)
    elif isinstance(o, list):
        for v in o: yield from walk(v, key)

def norm(x): return re.sub(r"[^a-z0-9]+", "", (x or "").lower())

def page_channel(handle):
    html = get("https://www.youtube.com/" + handle)
    m = re.search(r'"externalId":"(UC[\w-]{22})"', html)
    if not m: return None
    t = re.search(r'<meta property="og:title" content="([^"]+)"', html)
    return m.group(1), (re.sub(r"&amp;", "&", t.group(1)) if t else handle)

def search_channel(q):
    html = get("https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(q) + "&sp=EgIQAg%253D%253D")  # channels only
    m = re.search(r"var ytInitialData = (\{.*?\});<\/script>", html, re.S)
    if not m: return []
    out = []
    for v in walk(json.loads(m.group(1)), "channelRenderer"):
        try: out.append((v["channelId"], v["title"]["simpleText"]))
        except (KeyError, TypeError): pass
    return out

def resolve_channel(ref):
    ref = (ref or "").strip()
    if not ref: return None
    if re.fullmatch(r"UC[\w-]{22}", ref): return {"name": ref, "id": ref}
    m = re.search(r"youtube\.com/channel/(UC[\w-]{22})", ref)
    if m: return {"name": ref, "id": m.group(1)}
    m = re.search(r"youtube\.com/(@[\w.\-]+)", ref) or re.fullmatch(r"(@[\w.\-]+)", ref)
    if m:
        r = page_channel(m.group(1)); return {"name": r[1], "id": r[0]} if r else None
    q = norm(ref)
    if len(q) < 3: return None
    try:
        r = page_channel("@" + re.sub(r"\s+", "", ref))
        if r and norm(r[1]) == q: return {"name": r[1], "id": r[0]}
    except Exception: pass
    for cid, title in search_channel(ref)[:5]:
        if norm(title) == q: return {"name": title, "id": cid}
    return None

def resolve_all(channels):
    out, changed, bad = [], False, []
    for c in channels:
        if c.get("id"): out.append(c); continue
        ref = c.get("ref") or c.get("name")
        try: r = resolve_channel(ref)
        except Exception as e: print("    resolve failed:", ref, e); r = None
        if r:
            out.append({"name": r["name"], "id": r["id"]}); changed = True
            print("    resolved %r -> %s (%s)" % (ref, r["name"], r["id"]))
        else:
            out.append(c); bad.append({"channel": ref}); print("    COULD NOT RESOLVE channel %r" % ref)
    # drop duplicates by id, keep order
    seen, dedup = set(), []
    for c in out:
        k = c.get("id") or "n:" + norm(c.get("name"))
        if k in seen: continue
        seen.add(k); dedup.append(c)
    return dedup, changed or len(dedup) != len(out), bad

def _safe(fn, *a):
    try: return fn(*a)
    except Exception as e:
        print("    fetch failed:", a[0].get("name") if a and isinstance(a[0], dict) else a, e); return None

def main():
    if os.environ.get("YOUTUBE_NO_FETCH") == "1":
        print("==> YouTube: YOUTUBE_NO_FETCH=1, keeping last videos.json"); return
    cfg = json.loads(CHANNELS.read_text())
    st = cfg.get("settings") or {}
    total, max_age = int(st.get("total", 9)), int(st.get("max_age_days", 14))
    now = datetime.now(timezone.utc); cutoff = now - timedelta(days=max_age); today = now.astimezone(LA).date()
    chans, changed, unresolved = resolve_all([c for c in cfg.get("channels", []) if c.get("enabled", True) is not False and (c.get("id") or c.get("name"))])
    if changed and not os.environ.get("YOUTUBE_CHANNELS"):
        cfg["channels"] = chans; CHANNELS.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n")
    live = [c for c in chans if c.get("id")]
    with ThreadPoolExecutor(3) as ex:
        feeds = list(ex.map(lambda c: _safe(channel_feed, c), live))
    failed = [c["name"] for c, f in zip(live, feeds) if f is None]
    if live and len(failed) == len(live):
        print("WARNING: YouTube: every channel feed failed; keeping last videos.json"); return

    def usable(v):
        d = parse(v["published"])
        return bool(v["id"]) and d and d <= now + timedelta(hours=1) and v.get("views") != 0 and not BLOCK.search(v["title"] + " " + (v["channel"] or "")) and "#short" not in v["title"].lower()
    def normals(feed):
        """Newest normal (non-Short) uploads, up to 4 (older than max_age_days is allowed here so the page can show a channel's latest video)."""
        out = []
        cand = sorted([v for v in feed if usable(v)], key=lambda v: parse(v["published"]), reverse=True)
        for v in cand:
            if is_short(v["id"]): continue
            out.append(v)
            if len(out) >= 4: break
        if not out and cand:  # a Shorts-only channel: its newest uploads are all Shorts, so use them rather than hide the channel
            out = [dict(v, short=True) for v in cand[:2]]
        return out
    with ThreadPoolExecutor(3) as ex:
        per = list(ex.map(lambda f: normals(f) if f else [], feeds))

    cstat, firsts, rest = [], [], []
    for c, f, ns in zip(live, feeds, per):
        row = {"id": c["id"], "name": c["name"], "feed_ok": f is not None}
        if ns:
            t = [v for v in ns if parse(v["published"]).astimezone(LA).date() == today]
            row.update(latest_id=ns[0]["id"], latest_title=ns[0]["title"], latest_published=parse(ns[0]["published"]).isoformat(),
                       latest_url="https://www.youtube.com/watch?v=" + ns[0]["id"], new_today=bool(t), today_count=len(t))
            recent = [v for v in ns if parse(v["published"]) >= cutoff]
            if recent: firsts.append(recent[0]); rest += recent[1:]
            else: row["note"] = "latest upload is older than %d days" % max_age
        else:
            row.update(new_today=False, today_count=0, note="no uploads in its feed" if f is not None else "feed unavailable")
        cstat.append(row)
    for c in chans:
        if not c.get("id"): cstat.append({"id": None, "name": c.get("name"), "feed_ok": False, "new_today": False, "today_count": 0, "note": "not found on YouTube"})
    key = lambda v: parse(v["published"]); picks = sorted(firsts, key=key, reverse=True)[:total]
    if len(picks) < total:
        have = {v["id"] for v in picks}
        picks += sorted([v for v in rest if v["id"] not in have], key=key, reverse=True)[:total - len(picks)]
        picks.sort(key=key, reverse=True)

    videos = []
    for v in picks:
        th = re.sub(r"^https://i\d\.ytimg\.com/", "https://i.ytimg.com/", v.get("thumb") or "")
        if status(th) != 200:
            th = "https://i.ytimg.com/vi/%s/mqdefault.jpg" % v["id"]
            if status(th) != 200: print("    drop (no thumbnail):", v["id"]); continue
        videos.append({"id": v["id"], "title": v["title"], "channel": v["channel"], "channel_id": v["channel_id"], "published": parse(v["published"]).isoformat(),
                       "views": v.get("views"), "url": "https://www.youtube.com/watch?v=" + v["id"], "thumb": th,
                       "new_today": parse(v["published"]).astimezone(LA).date() == today})
    doc = {"generated_at": now.astimezone().isoformat(timespec="seconds"), "today": today.isoformat(), "max_age_days": max_age, "total": total,
           "channels_posted_today": sum(1 for c in cstat if c["new_today"]), "channel_count": len(cstat),
           "failed_channels": failed, "unresolved_channels": unresolved, "channels": cstat, "videos": videos}
    OUT.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    msg = "==> YouTube: %d channels, %d posted a new video today; %d videos on the slide" % (len(cstat), doc["channels_posted_today"], len(videos))
    if failed: msg += "; feeds failed: " + ", ".join(failed)
    if unresolved: msg += "; unresolved channels: " + ", ".join(u["channel"] for u in unresolved)
    print(msg)

if __name__ == "__main__":
    main()
