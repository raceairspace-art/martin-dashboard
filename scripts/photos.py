#!/usr/bin/env python3
"""Martin Dashboard photo library tool (TV kiosk + Photos tab).

Library: data/photos/manifest.json + data/photos/img/ (display, long edge <= 1920) + data/photos/thumb/ (480px).
Originals are NEVER stored in the repo (keep them in /workspace/martin-photo-originals/).

  scripts/photos.py add  PATH [PATH...] [--caption TEXT]   optimize image files/folders and add to manifest
  scripts/photos.py apply CHANGES.json                      apply a change set exported from the Photos & Channels tab
                                                            (photo edits and/or "channels": the new YouTube channel list)
  scripts/photos.py channels                                print the YouTube channel list (data/youtube/channels.json)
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

CHANNELS = ROOT / "data" / "youtube" / "channels.json"

def apply_channels(new):
    """Replace the YouTube channel list with the exported one (full list). Known channels keep their ids; entries without an id
    (a typed name, @handle or channel link) are looked up on YouTube by scripts/fetch_youtube.py at the next build."""
    doc = json.loads(CHANNELS.read_text()) if CHANNELS.is_file() else {"version": 2, "settings": {"total": 9, "max_age_days": 14}, "channels": []}
    byid = {c.get("id"): c for c in doc.get("channels", []) if c.get("id")}
    byname = {str(c.get("name", "")).lower(): c for c in doc.get("channels", [])}
    out, seen = [], set()
    for c in new:
        if isinstance(c, str): c = {"name": c}
        name = str(c.get("name") or c.get("ref") or "").strip()
        if not name: continue
        k = byid.get(c.get("id")) or byname.get(name.lower())
        e = {"name": k["name"], "id": k["id"]} if k and k.get("id") else ({"name": name, "id": c["id"]} if c.get("id") else {"name": name})
        key = e.get("id") or e["name"].lower()
        if key in seen: continue
        seen.add(key); out.append(e)
    doc["channels"] = out
    doc["updated_at"] = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    CHANNELS.parent.mkdir(parents=True, exist_ok=True)
    CHANNELS.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    print("channels (%d): %s" % (len(out), ", ".join(c["name"] + ("" if c.get("id") else " (to be looked up)") for c in out)))

def cmd_apply(a):
    ch = json.loads(Path(a.changes).read_text())
    if isinstance(ch.get("channels"), list):
        apply_channels(ch["channels"])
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

def cmd_channels(a):
    doc = json.loads(CHANNELS.read_text()) if CHANNELS.is_file() else {"channels": []}
    for c in doc.get("channels", []):
        print(c.get("id") or "(to be looked up)", "|", c["name"])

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
s = sub.add_parser("channels"); s.set_defaults(fn=cmd_channels)
a = ap.parse_args(); a.fn(a)
