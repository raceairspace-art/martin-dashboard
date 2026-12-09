#!/usr/bin/env python3
"""Martin Dashboard photo library tool (TV kiosk + Photos tab).

Library: data/photos/manifest.json + data/photos/img/ (display, long edge <= 1920) + data/photos/thumb/ (480px).
Originals are NEVER stored in the repo (keep them in /workspace/martin-photo-originals/).

  scripts/photos.py add  PATH [PATH...] [--caption TEXT]   optimize image files/folders and add to manifest
  scripts/photos.py apply CHANGES.json                      apply a change set exported from the Photos & Topics tab
                                                            (photo edits and/or "topics": the new YouTube topic list)
  scripts/photos.py topics                                  print the YouTube topics (data/youtube/topics.json)
  scripts/photos.py hide|show|remove ID [ID...]             edit the library by id
  scripts/photos.py list                                    print the library

Optimization: EXIF orientation baked in, ALL metadata (EXIF/GPS/XMP/ICC) stripped, long edge <= 1920,
progressive JPEG q82; thumbnails 480px q76. Re-adding the same source image is a no-op (id = sha1 of source).
"""
import argparse, hashlib, io, json, os, sys
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
LIB = Path(os.environ.get("PHOTOS_DIR") or ROOT / "data" / "photos")
EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}
MAX_EDGE, Q, THUMB_EDGE, THUMB_Q = 1920, 82, 480, 76

def load():
    p = LIB / "manifest.json"
    if p.is_file():
        return json.loads(p.read_text())
    return {"version": 1, "updated_at": None, "photos": []}

def save(m):
    m["updated_at"] = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    LIB.mkdir(parents=True, exist_ok=True)
    (LIB / "manifest.json").write_text(json.dumps(m, indent=2, ensure_ascii=False) + "\n")

def encode(im, edge, q):
    im = im.copy()
    im.thumbnail((edge, edge), Image.LANCZOS)
    buf = io.BytesIO()
    # No exif=/icc_profile= passed: nothing is carried over.
    im.save(buf, "JPEG", quality=q, optimize=True, progressive=True)
    return buf.getvalue(), im.size

def files_in(paths):
    out = []
    for p in map(Path, paths):
        if p.is_dir():
            out += sorted(f for f in p.iterdir() if f.suffix.lower() in EXTS)
        elif p.is_file():
            out.append(p)
        else:
            print("skip (not found):", p, file=sys.stderr)
    return out

def cmd_add(a):
    try:
        import pillow_heif; pillow_heif.register_heif_opener()
    except Exception:
        pass
    m = load(); have = {p["id"] for p in m["photos"]}
    (LIB / "img").mkdir(parents=True, exist_ok=True); (LIB / "thumb").mkdir(parents=True, exist_ok=True)
    today = datetime.now().strftime("%Y-%m-%d")
    for f in files_in(a.paths):
        raw = f.read_bytes()
        pid = "p" + hashlib.sha1(raw).hexdigest()[:10]
        if pid in have:
            print(f"= {f.name}: already in library as {pid}"); continue
        im = Image.open(io.BytesIO(raw)); im = ImageOps.exif_transpose(im)
        if im.mode != "RGB":
            im = im.convert("RGB")
        big, (w, h) = encode(im, MAX_EDGE, Q)
        small, _ = encode(im, THUMB_EDGE, THUMB_Q)
        (LIB / "img" / f"{pid}.jpg").write_bytes(big)
        (LIB / "thumb" / f"{pid}.jpg").write_bytes(small)
        m["photos"].append({"id": pid, "file": f"img/{pid}.jpg", "thumb": f"thumb/{pid}.jpg", "w": w, "h": h,
                            "bytes": len(big), "enabled": True, "caption": a.caption or "", "added": today})
        print(f"+ {f.name}: {len(raw)/1e6:.2f} MB -> {len(big)/1e3:.0f} KB ({w}x{h}) as {pid}")
    save(m)

def drop_files(p):
    for k in ("file", "thumb"):
        fp = LIB / p.get(k, "")
        if p.get(k) and fp.is_file():
            fp.unlink()

def cmd_edit(a):
    m = load(); ids = set(a.ids)
    if a.cmd == "remove":
        gone = [p for p in m["photos"] if p["id"] in ids]
        for p in gone: drop_files(p)
        m["photos"] = [p for p in m["photos"] if p["id"] not in ids]
    else:
        for p in m["photos"]:
            if p["id"] in ids: p["enabled"] = a.cmd == "show"
    save(m)

TOPICS = ROOT / "data" / "youtube" / "topics.json"

def clean_channels(new, old):
    """Channels exported from the tab: [{name, id?, ref?, any?}]. Keep ids/flags of known channels; entries without an id are
    looked up on YouTube by scripts/fetch_youtube.py at the next build (typed names, @handles or channel links)."""
    byid = {c.get("id"): c for c in old if c.get("id")}
    byname = {str(c.get("name", "")).lower(): c for c in old}
    out = []
    for c in new:
        if isinstance(c, str): c = {"name": c}
        name = str(c.get("name") or c.get("ref") or "").strip()
        if not name: continue
        k = byid.get(c.get("id")) or byname.get(name.lower())
        if k: out.append(dict(k)); continue
        e = {"name": name}
        if c.get("id"): e["id"] = c["id"]
        out.append(e)
    return out

def apply_topics(new):
    """Replace the topic list with the exported one; keep channels/search of known ids unless the export sets them."""
    doc = json.loads(TOPICS.read_text()) if TOPICS.is_file() else {"version": 1, "settings": {"total": 12, "max_age_days": 21}, "topics": []}
    old = {t["id"]: t for t in doc.get("topics", [])}
    out = []
    for t in new:
        name = str(t.get("name") or "").strip()
        if not name:
            continue
        tid = str(t.get("id") or name).strip()
        base = dict(old.get(tid, {}))
        base.update({"id": tid, "name": name, "enabled": t.get("enabled", True) is not False,
                     "search": str(t.get("search") or base.get("search") or name).strip(),
                     "channels": clean_channels(t["channels"], base.get("channels", [])) if isinstance(t.get("channels"), list) else base.get("channels", [])})
        out.append(base)
    doc["topics"] = out
    doc["updated_at"] = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    TOPICS.parent.mkdir(parents=True, exist_ok=True)
    TOPICS.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    print("topics:", ", ".join(("" if t["enabled"] else "(off) ") + t["name"] + (" [" + ", ".join(c["name"] for c in t["channels"]) + "]" if t["channels"] else "") for t in out))
    print("channel names without an id are looked up on the next build (scripts/fetch_youtube.py)")

def cmd_apply(a):
    ch = json.loads(Path(a.changes).read_text())
    if isinstance(ch.get("topics"), list):
        apply_topics(ch["topics"])
    if not any(k in ch for k in ("hide", "show", "remove", "order", "add", "captions")):
        return
    m = load()
    by = {p["id"]: p for p in m["photos"]}
    for pid in ch.get("hide", []):
        if pid in by: by[pid]["enabled"] = False
    for pid in ch.get("show", []):
        if pid in by: by[pid]["enabled"] = True
    for pid in ch.get("remove", []):
        if pid in by: drop_files(by.pop(pid))
    for pid, cap in (ch.get("captions") or {}).items():
        if pid in by: by[pid]["caption"] = cap
    order = [i for i in ch.get("order", []) if i in by]
    rest = [p for p in m["photos"] if p["id"] in by and p["id"] not in order]
    m["photos"] = [by[i] for i in order] + rest
    save(m)
    print("applied; added files (ch['add']) must be run through 'add':", ", ".join(x.get("file", "?") for x in ch.get("add", [])) or "none")

def cmd_topics(a):
    doc = json.loads(TOPICS.read_text()) if TOPICS.is_file() else {"topics": []}
    for t in doc.get("topics", []):
        print("on " if t.get("enabled", True) else "off", t["id"], "|", t["name"], "| search:", t.get("search"), "|", ", ".join(c["name"] + ("" if c.get("id") else " (unresolved)") for c in t.get("channels") or []) or "no channels")

def cmd_list(a):
    for p in load()["photos"]:
        print(("on " if p.get("enabled", True) else "off"), p["id"], f'{p["w"]}x{p["h"]}', f'{p["bytes"]//1000}KB', p.get("caption", ""))

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
sub = ap.add_subparsers(dest="cmd", required=True)
s = sub.add_parser("add"); s.add_argument("paths", nargs="+"); s.add_argument("--caption"); s.set_defaults(fn=cmd_add)
s = sub.add_parser("apply"); s.add_argument("changes"); s.set_defaults(fn=cmd_apply)
for c in ("hide", "show", "remove"):
    s = sub.add_parser(c); s.add_argument("ids", nargs="+"); s.set_defaults(fn=cmd_edit)
s = sub.add_parser("list"); s.set_defaults(fn=cmd_list)
s = sub.add_parser("topics"); s.set_defaults(fn=cmd_topics)
a = ap.parse_args(); a.fn(a)
