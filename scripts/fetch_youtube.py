#!/usr/bin/env python3
"""YouTube slide for the TV kiosk: data/youtube/topics.json -> data/youtube/videos.json.

Runs at publish time from scripts/build_dist.sh (no API key, no bot routine). For each enabled topic it reads the
public channel RSS feeds listed in the topic (https://www.youtube.com/feeds/videos.xml?channel_id=...). A topic with
no channels, or not enough recent uploads, is filled from YouTube's public search page (uploaded this month), and each
search pick's exact upload date is read from its watch page. Every video kept is real: id, title, channel and date
come from YouTube this run, and its thumbnail URL is checked (HTTP 200) before it is written.

Settings: total (slots), max_age_days, bonus_topics (topic ids that get the first extra slots; the rest go to the newest uploads).
Optional per topic: "match" = words a channel upload's title must contain (channels with "any": true are exempt).
Channels: a topic's "channels" are [{"name","id"}]; an entry typed without an id (a name, @handle, channel URL or UC id) is resolved
here (and the id saved back into topics.json when run from the repo). Unresolvable ones are listed in "unresolved_channels", never guessed.
A topic with channels is fetched from those channels ONLY; search words are used only for topics with no channels. videos.json also
records per channel whether it posted a new video today (America/Los_Angeles) in "channels", and "new_today" on each video.
Rules: newest first, at most one video per channel per topic before repeating, no Shorts, no premieres/upcoming
streams with 0 views, no gambling titles, not older than settings.max_age_days. Slots (settings.total, default 9) are
split evenly across enabled topics; a topic with nothing recent is listed in "empty_topics" and its slots go to
topics that have more recent uploads. On a network failure the last videos.json is kept (non-fatal).

  python3 scripts/fetch_youtube.py            # refresh data/youtube/videos.json
  YOUTUBE_NO_FETCH=1 python3 scripts/fetch_youtube.py   # skip (keep last file)
  YOUTUBE_TOPICS=... YOUTUBE_OUT=...                     # other paths (used by the GitHub Action)
"""
import json, os, re, sys, urllib.request, urllib.parse, urllib.error
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "data" / "youtube"
TOPICS = Path(os.environ.get("YOUTUBE_TOPICS") or DIR / "topics.json")
OUT = Path(os.environ.get("YOUTUBE_OUT") or DIR / "videos.json")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", "Accept-Language": "en-US,en;q=0.9"}
LA = ZoneInfo("America/Los_Angeles")
NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015", "m": "http://search.yahoo.com/mrss/"}
BLOCK = re.compile(r"casino|gambl|betting|sportsbook|poker|slot machine|\bslots\b|blackjack|roulette|parlay|lottery|giveaway", re.I)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
_nr = urllib.request.build_opener(NoRedirect)

def get(url, timeout=20):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")

def status(url, opener=None):
    try:
        req = urllib.request.Request(url, headers=UA, method="HEAD")
        with (opener or urllib.request.build_opener()).open(req, timeout=15) as r: return r.status
    except urllib.error.HTTPError as e: return e.code
    except Exception: return 0

def is_short(vid):
    return status("https://www.youtube.com/shorts/" + vid, _nr) == 200

def channel_feed(ch):
    xml = get("https://www.youtube.com/feeds/videos.xml?channel_id=" + urllib.parse.quote(ch["id"]))
    root = ET.fromstring(xml)
    out = []
    for e in root.findall("a:entry", NS):
        g = e.find("m:group", NS)
        st = g.find("m:community/m:statistics", NS) if g is not None else None
        th = g.find("m:thumbnail", NS) if g is not None else None
        out.append({"id": e.findtext("yt:videoId", "", NS), "title": e.findtext("a:title", "", NS).strip(),
                    "channel": e.findtext("a:author/a:name", "", NS) or ch.get("name"), "channel_id": ch["id"],
                    "published": e.findtext("a:published", "", NS), "views": int(st.get("views", 0)) if st is not None else None,
                    "thumb": th.get("url") if th is not None else None, "via": "channel"})
    return out

def walk(o, key):
    if isinstance(o, dict):
        if key in o: yield o[key]
        for v in o.values(): yield from walk(v, key)
    elif isinstance(o, list):
        for v in o: yield from walk(v, key)

def secs(t):
    n = 0
    for p in (t or "").split(":"):
        if not p.isdigit(): return 0
        n = n * 60 + int(p)
    return n

def search(q, sp="EgIIAw%253D%253D"):
    # sp: EgIIAw== uploaded this week, EgIIBA== this month (relevance order within that window)
    html = get("https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(q) + "&sp=" + sp)
    m = re.search(r"var ytInitialData = (\{.*?\});<\/script>", html, re.S)
    if not m: return []
    out = []
    for v in walk(json.loads(m.group(1)), "videoRenderer"):
        try:
            if secs((v.get("lengthText") or {}).get("simpleText")) < 90: continue  # skip Shorts/live
            run = v["ownerText"]["runs"][0]
            out.append({"id": v["videoId"], "title": v["title"]["runs"][0]["text"].strip(), "channel": run["text"],
                        "channel_id": run["navigationEndpoint"]["browseEndpoint"]["browseId"], "published": None,
                        "views": None, "thumb": "https://i.ytimg.com/vi/%s/hqdefault.jpg" % v["videoId"], "via": "search"})
        except (KeyError, IndexError, TypeError):
            continue
    return out

def watch_date(vid):
    html = get("https://www.youtube.com/watch?v=" + vid)
    m = re.search(r'"(?:uploadDate|publishDate)":"([^"]+)"', html) or re.search(r'itemprop="datePublished" content="([^"]+)"', html)
    return m.group(1) if m else None

def parse(ts):
    try:
        d = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except Exception: return None

def norm(x): return re.sub(r"[^a-z0-9]+", "", (x or "").lower())

def page_channel(handle):
    """Public channel page -> (channel id, display name) or None."""
    html = get("https://www.youtube.com/" + handle)
    m = re.search(r'"externalId":"(UC[\w-]{22})"', html)
    if not m: return None
    t = re.search(r'<meta property="og:title" content="([^"]+)"', html)
    return m.group(1), (re.sub(r"&amp;", "&", t.group(1)) if t else handle)

def search_channel(q):
    html = get("https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(q) + "&sp=EgIQAg%253D%253D")
    m = re.search(r"var ytInitialData = (\{.*?\});<\/script>", html, re.S)
    if not m: return []
    out = []
    for v in walk(json.loads(m.group(1)), "channelRenderer"):
        try: out.append((v["channelId"], v["title"]["simpleText"]))
        except (KeyError, TypeError): pass
    return out

def resolve_channel(ref):
    """Typed channel (name, @handle, channel URL or UC id) -> {"name","id"} or None. Never guesses: a plain name must match a
    YouTube channel title exactly (ignoring case/spacing/punctuation) or by a @handle with the same letters."""
    ref = (ref or "").strip()
    if not ref: return None
    if re.fullmatch(r"UC[\w-]{22}", ref): return {"name": ref, "id": ref}
    m = re.search(r"youtube\.com/channel/(UC[\w-]{22})", ref)
    if m: return {"name": ref, "id": m.group(1)}
    m = re.search(r"youtube\.com/(@[\w.\-]+)", ref) or (re.fullmatch(r"(@[\w.\-]+)", ref))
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

def resolve_topics(topics):
    """Fill in missing channel ids (typed on the Photos & Topics page). Returns (changed, unresolved[(topic, typed)])."""
    changed, bad = False, []
    for t in topics:
        out = []
        for c in t.get("channels") or []:
            if c.get("id"): out.append(c); continue
            ref = c.get("ref") or c.get("name")
            try: r = resolve_channel(ref)
            except Exception as e: print("    resolve failed:", ref, e); r = None
            if r:
                out.append({"name": r["name"], "id": r["id"], "any": True}); changed = True
                print("    resolved %r -> %s (%s)" % (ref, r["name"], r["id"]))
            else:
                out.append(c); bad.append({"topic": t["name"], "channel": ref}); print("    COULD NOT RESOLVE channel %r for topic %s" % (ref, t["name"]))
        t["channels"] = out
    return changed, bad

def main():
    if os.environ.get("YOUTUBE_NO_FETCH") == "1":
        print("==> YouTube: YOUTUBE_NO_FETCH=1, keeping last videos.json"); return
    cfg = json.loads(TOPICS.read_text())
    st = cfg.get("settings") or {}
    total, max_age = int(st.get("total", 9)), int(st.get("max_age_days", 21))
    now = datetime.now(timezone.utc); cutoff = now - timedelta(days=max_age)
    all_topics = cfg.get("topics", [])
    topics = [t for t in all_topics if t.get("enabled", True) and t.get("name")]
    changed, unresolved = resolve_topics(topics)
    if changed and not os.environ.get("YOUTUBE_TOPICS"):  # remember resolved ids in the topic list (not when run from the Action)
        TOPICS.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n")
    if not topics:
        doc = {"generated_at": now.astimezone().isoformat(timespec="seconds"), "topics": [], "empty_topics": [], "videos": []}
        OUT.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n"); print("==> YouTube: no enabled topics"); return
    chans = {c["id"]: c for t in topics for c in t.get("channels") or [] if c.get("id")}
    with ThreadPoolExecutor(8) as ex:
        feeds = dict(zip(chans, ex.map(lambda c: _safe(channel_feed, chans[c]), chans)))
    failed = [chans[c]["name"] for c, f in feeds.items() if f is None]
    if chans and len(failed) == len(chans):
        print("WARNING: YouTube: every channel feed failed; keeping last videos.json"); return
    seen, pools = set(), {}
    for t in topics:
        cand = []
        words = [w for w in (t.get("match") or []) if w]
        rx = re.compile(r"\b(" + "|".join(re.escape(w) for w in words) + r")", re.I) if words else None
        for c in t.get("channels") or []:
            # A topic's optional "match" words keep off-topic uploads of mixed channels out ("any": true skips the check).
            cand += [v for v in feeds.get(c.get("id")) or [] if not rx or c.get("any") or rx.search(v["title"])]
        pools[t["id"]] = cand
    def ok(v):
        d = parse(v.get("published") or "")
        return bool(v["id"]) and d and d >= cutoff and d <= now + timedelta(hours=1) and v.get("views") != 0 \
            and not BLOCK.search(v["title"] + " " + (v["channel"] or "")) and "#short" not in v["title"].lower()
    def ranked(pool):
        pool = sorted([v for v in pool if ok(v)], key=lambda v: v["published"], reverse=True)
        # round-robin by channel so one channel can't fill a topic
        by, order = {}, []
        for v in pool:
            if v["channel_id"] not in by: by[v["channel_id"]] = []; order.append(v["channel_id"])
            by[v["channel_id"]].append(v)
        out, i = [], 0
        while any(by.values()):
            for c in order:
                if by[c]: out.append(by[c].pop(0))
        return out
    n = len(topics)
    # Every enabled topic gets one slot (or total // n if total >= 2n); extra slots go first to settings.bonus_topics (in order),
    # and whatever is left goes to whichever topic has the newest unused upload.
    base = [total // n if total >= 2 * n else min(1, total // n if total >= n else 1) for _ in topics]
    if total < n: base = [1 if i < total else 0 for i in range(n)]
    left = total - sum(base)
    for tid in list(st.get("bonus_topics") or []):
        for i, t in enumerate(topics):
            if t["id"] == tid and left > 0: base[i] += 1; left -= 1
    picks = {t["id"]: [] for t in topics}; extra = {}
    def take(t, k):
        lst = extra.setdefault(t["id"], ranked(pools[t["id"]]))
        while lst and len(picks[t["id"]]) < k:
            v = lst.pop(0)
            if v["id"] in seen: continue
            if v["via"] == "channel" and is_short(v["id"]): continue
            v = dict(v); v["topic"] = t["id"]; picks[t["id"]].append(v); seen.add(v["id"])
    def fill_search(t, k):
        q = (t.get("search") or t["name"]).strip()
        for sp in ("EgIIAw%253D%253D", "EgIIBA%253D%253D"):  # this week, then this month
            if len(picks[t["id"]]) >= k: return
            try: res = search(q, sp)
            except Exception as e: print("    search failed for", q, e); return
            cand = [v for v in res if v["id"] not in seen and not BLOCK.search(v["title"] + " " + v["channel"])][:10]
            with ThreadPoolExecutor(5) as ex:
                dates = list(ex.map(lambda v: _safe(watch_date, v["id"]), cand))
            for v, d in zip(cand, dates): v["published"] = d
            used = {x["channel_id"] for x in picks[t["id"]]}
            cand = sorted([v for v in cand if ok(v)], key=lambda v: (v["channel_id"] in used, -parse(v["published"]).timestamp()))
            for v in cand:
                if len(picks[t["id"]]) >= k: break
                if v["id"] in seen or v["channel_id"] in used: continue
                v = dict(v); v["topic"] = t["id"]; picks[t["id"]].append(v); seen.add(v["id"]); used.add(v["channel_id"])
    for t, k in zip(topics, base):
        take(t, k)
        # A topic with named channels is channel-only (no broad search). Search words are used only when no channel was named.
        if len(picks[t["id"]]) < k and not t.get("channels"): fill_search(t, k)
    short = total - sum(len(p) for p in picks.values())
    while short > 0:  # leftover slots: the topic whose next unused upload is newest
        best = None
        for t in topics:
            lst = extra.setdefault(t["id"], ranked(pools[t["id"]]))
            while lst and lst[0]["id"] in seen: lst.pop(0)
            if lst and (best is None or lst[0]["published"] > best[1]): best = (t, lst[0]["published"])
        if not best: break
        t = best[0]; before = len(picks[t["id"]]); take(t, before + 1)
        if len(picks[t["id"]]) > before: short -= 1
    videos = []
    for t in topics:
        for v in sorted(picks[t["id"]], key=lambda v: v["published"], reverse=True):
            th = v.get("thumb") or ""
            th = re.sub(r"^https://i\d\.ytimg\.com/", "https://i.ytimg.com/", th)
            if status(th) != 200:
                th = "https://i.ytimg.com/vi/%s/mqdefault.jpg" % v["id"]
                if status(th) != 200: print("    drop (no thumbnail):", v["id"]); continue
            videos.append({"id": v["id"], "topic": t["id"], "topic_name": t["name"], "title": v["title"], "channel": v["channel"],
                           "channel_id": v["channel_id"], "published": parse(v["published"]).isoformat(), "views": v.get("views"),
                           "url": "https://www.youtube.com/watch?v=" + v["id"], "thumb": th, "source": v["via"]})
    today = now.astimezone(LA).date()
    def posted_today(v): return parse(v["published"]).astimezone(LA).date() == today
    for v in videos: v["new_today"] = posted_today(v)
    cstat = []
    for t in topics:
        for c in t.get("channels") or []:
            f = sorted([e for e in (feeds.get(c.get("id")) or []) if parse(e.get("published") or "") and e.get("views") != 0], key=lambda e: e["published"], reverse=True)
            row = {"topic": t["id"], "topic_name": t["name"], "name": c.get("name"), "id": c.get("id"), "resolved": bool(c.get("id")), "feed_ok": bool(c.get("id")) and feeds.get(c["id"]) is not None}
            if f:
                row.update(latest_title=f[0]["title"], latest_published=parse(f[0]["published"]).isoformat(), latest_url="https://www.youtube.com/watch?v=" + f[0]["id"],
                           new_today=any(posted_today(e) for e in f), today_count=sum(1 for e in f if posted_today(e)))
            else: row["new_today"] = False
            cstat.append(row)
    empty = [t["name"] for t in topics if not picks[t["id"]]]
    doc = {"generated_at": now.astimezone().isoformat(timespec="seconds"), "max_age_days": max_age, "total": total,
           "topics": [{"id": t["id"], "name": t["name"], "count": sum(1 for v in videos if v["topic"] == t["id"])} for t in topics],
           "empty_topics": empty, "failed_channels": failed, "unresolved_channels": unresolved,
           "today": today.isoformat(), "channels": cstat, "videos": videos}
    OUT.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    msg = "==> YouTube: %d videos across %d topics" % (len(videos), n)
    if empty: msg += "; nothing recent for " + ", ".join(empty)
    if failed: msg += "; feeds failed: " + ", ".join(failed)
    if unresolved: msg += "; unresolved channels: " + ", ".join(u["channel"] for u in unresolved)
    msg += "; channels with a new video today: %d/%d" % (sum(1 for c in cstat if c["new_today"]), len(cstat))
    print(msg)

def _safe(fn, *a):
    try: return fn(*a)
    except Exception as e:
        print("    fetch failed:", a[0].get("name") if a and isinstance(a[0], dict) else a, e); return None

if __name__ == "__main__":
    main()
