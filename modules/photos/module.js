/* Photos tab (#/photos): the photo library the TV kiosk reads (data/photos/manifest.json).
   STATIC PUBLIC SITE: nothing here is written back to the repo and no token is used. Local edits (hide, remove, reorder,
   photos added from this device) live in THIS browser only (localStorage + IndexedDB). "Download change set" exports
   what to publish; the TV only changes after those changes are published (send them to Grok Bot / ask in chat). */
(function (global) {
  const LS = "martin-photos-local-v1";
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const S = { manifest: null, local: null, added: [], urls: {}, root: null, msg: "" };

  /* ---------- local state ---------- */
  function loadLocal() {
    try { const o = JSON.parse(localStorage.getItem(LS) || "null"); if (o && typeof o === "object") return { enabled: o.enabled || {}, removed: o.removed || [], order: o.order || [] }; } catch (e) {}
    return { enabled: {}, removed: [], order: [] };
  }
  function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(S.local)); } catch (e) { S.msg = "Could not save in this browser (storage full or blocked)."; } }

  /* ---------- IndexedDB (photos added from this device) ---------- */
  function db() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("martin-photos", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("added", { keyPath: "id" });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function idb(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => { const tx = d.transaction("added", mode); const st = tx.objectStore("added"); const q = fn(st); tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error); });
  }
  const idbAll = () => idb("readonly", (st) => st.getAll()).then((x) => x || []).catch(() => []);
  const idbPut = (rec) => idb("readwrite", (st) => st.put(rec));
  const idbDel = (id) => idb("readwrite", (st) => st.delete(id));
  const idbClear = () => idb("readwrite", (st) => st.clear());

  /* ---------- image resize (canvas drops EXIF/GPS; orientation baked in) ---------- */
  async function shrink(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch (e) {
      bmp = await new Promise((res, rej) => { const u = URL.createObjectURL(file); const im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = rej; im.src = u; });
    }
    const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
    const k = Math.min(1, 1920 / Math.max(w0, h0));
    const w = Math.round(w0 * k), h = Math.round(h0 * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.82));
    if (!blob) throw new Error("could not encode");
    return { blob, w, h };
  }
  const rid = () => "L" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------- model ---------- */
  function items() {
    const pub = ((S.manifest && S.manifest.photos) || []);
    const L = S.local, list = [];
    pub.forEach((p) => list.push({ id: p.id, kind: "pub", p, enabled: L.enabled[p.id] != null ? L.enabled[p.id] : p.enabled !== false, pubEnabled: p.enabled !== false, removed: L.removed.indexOf(p.id) >= 0, src: "data/photos/" + (p.thumb || p.file), w: p.w, h: p.h, bytes: p.bytes }));
    S.added.forEach((a) => list.push({ id: a.id, kind: "local", a, enabled: L.enabled[a.id] != null ? L.enabled[a.id] : true, removed: false, src: S.urls[a.id] || (S.urls[a.id] = URL.createObjectURL(a.blob)), w: a.w, h: a.h, bytes: a.blob.size }));
    const pos = {}; L.order.forEach((id, i) => { pos[id] = i; });
    const known = list.filter((x) => pos[x.id] != null).sort((a, b) => pos[a.id] - pos[b.id]);
    const rest = list.filter((x) => pos[x.id] == null);
    return known.concat(rest);
  }
  function move(id, dir) {
    const ids = items().map((x) => x.id), i = ids.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]);
    S.local.order = ids; saveLocal(); draw();
  }
  function changeSet() {
    const it = items();
    const hide = [], show = [], remove = [];
    it.filter((x) => x.kind === "pub").forEach((x) => {
      if (x.removed) remove.push(x.id);
      else if (x.pubEnabled && !x.enabled) hide.push(x.id);
      else if (!x.pubEnabled && x.enabled) show.push(x.id);
    });
    const add = it.filter((x) => x.kind === "local" && x.enabled).map((x) => ({ id: x.id, file: "added/" + x.id + ".jpg", name: x.a.name, w: x.w, h: x.h }));
    const order = it.filter((x) => x.kind === "pub" && !x.removed).map((x) => x.id);
    const orderChanged = JSON.stringify(order) !== JSON.stringify(((S.manifest && S.manifest.photos) || []).map((p) => p.id).filter((id) => remove.indexOf(id) < 0));
    const tc = global.ChannelsModule && ChannelsModule.changeSet ? ChannelsModule.changeSet() : null;
    return { generated_at: new Date().toISOString(), base_manifest_updated_at: (S.manifest && S.manifest.updated_at) || null, hide, show, remove, add, order: orderChanged ? order : undefined,
      channels: tc ? tc.channels : undefined,
      note: "Made on the Photos & Channels tab. Nothing is live until Grok Bot publishes it (python3 scripts/photos.py apply changes.json). Added photos are in this zip under added/; channels (if present) is the full new YouTube channel list." };
  }
  const hasChanges = () => { const c = changeSet(); return c.hide.length + c.show.length + c.remove.length + c.add.length > 0 || !!c.order || !!c.channels; };

  /* ---------- zip (store only) ---------- */
  const T = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
    files.forEach((f) => {
      const name = enc.encode(f.name), c = crc(f.data), n = f.data.length;
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint32(14, c, true); h.setUint32(18, n, true); h.setUint32(22, n, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, f.data);
      const g = new DataView(new ArrayBuffer(46)); g.setUint32(0, 0x02014b50, true); g.setUint16(4, 20, true); g.setUint16(6, 20, true); g.setUint16(8, 0x800, true); g.setUint32(16, c, true); g.setUint32(20, n, true); g.setUint32(24, n, true); g.setUint16(28, name.length, true); g.setUint32(42, off, true);
      cen.push(new Uint8Array(g.buffer), name); off += 30 + name.length + n;
    });
    const csz = cen.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csz, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(cen, [new Uint8Array(e.buffer)]), { type: "application/zip" });
  }
  function download(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

  async function exportZip() {
    const cs = changeSet(), enc = new TextEncoder(), files = [{ name: "changes.json", data: enc.encode(JSON.stringify(cs, null, 2)) }];
    for (const a of cs.add) { const rec = S.added.find((x) => x.id === a.id); if (rec) files.push({ name: a.file, data: new Uint8Array(await rec.blob.arrayBuffer()) }); }
    download(zip(files), "photo-changes-" + stamp() + ".zip");
  }
  const exportJson = () => download(new Blob([JSON.stringify(changeSet(), null, 2)], { type: "application/json" }), "photo-changes-" + stamp() + ".json");
  async function copyJson() {
    const t = JSON.stringify(changeSet(), null, 2);
    try { await navigator.clipboard.writeText(t); S.msg = "Change list copied."; } catch (e) { S.msg = "Copy was blocked; use Download instead."; }
    draw();
  }
  async function addFiles(files) {
    let n = 0, bad = 0;
    for (const f of Array.from(files)) {
      if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) { bad++; continue; }
      try { const r = await shrink(f); const rec = { id: rid(), name: f.name, blob: r.blob, w: r.w, h: r.h, added: new Date().toISOString() }; await idbPut(rec); S.added.push(rec); n++; }
      catch (e) { bad++; }
    }
    S.msg = (n ? n + " photo" + (n > 1 ? "s" : "") + " added in this browser (resized to 1920px, location data removed)." : "") + (bad ? " " + bad + " file" + (bad > 1 ? "s" : "") + " couldn't be read (HEIC from some browsers needs a JPEG or PNG)." : "");
    draw();
  }
  async function resetLocal() {
    if (!confirm("Discard all changes made in this browser, including photos you added here?")) return;
    S.local = { enabled: {}, removed: [], order: [] }; saveLocal(); await idbClear().catch(() => {}); S.added = []; Object.values(S.urls).forEach((u) => URL.revokeObjectURL(u)); S.urls = {}; S.msg = "Local changes discarded."; draw();
  }

  /* ---------- view ---------- */
  const kb = (b) => (b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.round(b / 1000) + " KB");
  function draw() {
    const root = S.root; if (!root) return;
    const it = items(), pubN = it.filter((x) => x.kind === "pub").length;
    const onTv = it.filter((x) => x.kind === "pub" && x.pubEnabled).length;
    const ch = changeSet(), dirty = hasChanges();
    const cards = it.map((x, i) => {
      const st = x.kind === "local" ? '<span class="ph-badge local">This browser only</span>' : x.removed ? '<span class="ph-badge rm">Marked for removal</span>' : !x.enabled ? '<span class="ph-badge off">Hidden</span>' : x.pubEnabled ? '<span class="ph-badge live">On the TV</span>' : '<span class="ph-badge local">Will show on TV once published</span>';
      const cls = "ph-card" + (x.removed ? " is-removed" : !x.enabled ? " is-off" : "");
      return '<div class="' + cls + '" data-id="' + esc(x.id) + '"><div class="ph-thumb"><img loading="lazy" src="' + esc(x.src) + '" alt="' + esc((x.p && (x.p.alt || x.p.caption)) || "Photo " + (i + 1)) + '" />' + st + "</div>" +
        '<div class="ph-meta">' + (x.w ? x.w + "×" + x.h + " · " : "") + kb(x.bytes || 0) + (x.p && x.p.caption ? " · " + esc(x.p.caption) : "") + "</div>" +
        '<div class="ph-actions">' +
        '<button type="button" data-act="left" title="Move earlier"' + (i === 0 ? " disabled" : "") + '>◀</button><button type="button" data-act="right" title="Move later"' + (i === it.length - 1 ? " disabled" : "") + ">▶</button>" +
        (x.removed ? '<button type="button" data-act="undo">Undo remove</button>' : '<button type="button" data-act="toggle">' + (x.enabled ? "Hide" : "Show") + '</button><button type="button" class="danger" data-act="remove">Remove</button>') +
        "</div></div>";
    }).join("");
    const summary = dirty
      ? "Unpublished changes in this browser: " + [ch.add.length && ch.add.length + " added", ch.hide.length && ch.hide.length + " hidden", ch.show.length && ch.show.length + " shown", ch.remove.length && ch.remove.length + " to remove", ch.order && "new order", ch.channels && "YouTube channel list changed"].filter(Boolean).join(", ") + "."
      : "No local changes. This view matches what the TV is set to show.";
    root.innerHTML =
      '<div class="ph-note"><b>Heads up:</b> this page is public and static, so photo and channel changes here are saved only in this browser and <b>do not reach the TV</b>. To update the TV, download the change set and send it to Grok Bot, or just send photos and removal requests in chat and they get published.</div>' +
      '<div class="ph-bar"><div class="ph-count"><b>' + pubN + "</b> published · <b>" + onTv + "</b> on the TV rotation" + (S.added.length ? " · <b>" + S.added.length + "</b> added here" : "") + "</div>" +
      '<div class="ph-bar-actions"><label class="ph-btn primary">+ Add photos<input id="ph-file" type="file" accept="image/*" multiple hidden /></label>' +
      '<button type="button" class="ph-btn" data-bar="zip"' + (dirty ? "" : " disabled") + '>Download change set (.zip)</button>' +
      '<button type="button" class="ph-btn" data-bar="json"' + (dirty ? "" : " disabled") + '>changes.json</button>' +
      '<button type="button" class="ph-btn" data-bar="copy"' + (dirty ? "" : " disabled") + '>Copy list</button>' +
      '<button type="button" class="ph-btn quiet" data-bar="reset"' + (dirty ? "" : " disabled") + ">Discard local changes</button></div></div>" +
      '<div class="ph-status' + (dirty ? " dirty" : "") + '">' + esc(summary) + (S.msg ? " " + esc(S.msg) : "") + "</div>" +
      (it.length ? '<div class="ph-grid">' + cards + "</div>" : '<p class="empty-state">No photos in the library yet. Add some here, or send them to Grok Bot in chat.</p>') +
      '<p class="ph-foot">Published library: <code>data/photos/manifest.json</code>' + (S.manifest && S.manifest.updated_at ? " · updated " + esc(new Date(S.manifest.updated_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) + " PT" : "") + ". Photos are resized to 1920px with location data removed before they are published.</p>";
    S.msg = "";
  }

  async function render(root) {
    S.root = root; S.local = loadLocal();
    if (!root.dataset.bound) {
      root.dataset.bound = "1";
      root.addEventListener("change", (e) => { if (e.target && e.target.id === "ph-file") { const f = e.target.files; if (f && f.length) addFiles(f); e.target.value = ""; } });
      root.addEventListener("click", (e) => {
        const bar = e.target.closest("[data-bar]");
        if (bar && !bar.disabled) { const k = bar.dataset.bar; if (k === "zip") exportZip(); else if (k === "json") exportJson(); else if (k === "copy") copyJson(); else if (k === "reset") resetLocal(); return; }
        const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
        const card = b.closest(".ph-card"), id = card && card.dataset.id, act = b.dataset.act, x = items().find((y) => y.id === id); if (!x) return;
        if (act === "left") return move(id, -1);
        if (act === "right") return move(id, 1);
        if (act === "toggle") { S.local.enabled[id] = !x.enabled; saveLocal(); return draw(); }
        if (act === "undo") { S.local.removed = S.local.removed.filter((r) => r !== id); saveLocal(); return draw(); }
        if (act === "remove") {
          if (x.kind === "local") { S.added = S.added.filter((a) => a.id !== id); idbDel(id).catch(() => {}); delete S.local.enabled[id]; S.local.order = S.local.order.filter((o) => o !== id); }
          else if (S.local.removed.indexOf(id) < 0) S.local.removed.push(id);
          saveLocal(); draw();
        }
      });
    }
    root.innerHTML = '<p class="empty-state">Loading photos…</p>';
    try {
      const r = await fetch("data/photos/manifest.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      S.manifest = await r.json();
    } catch (e) { S.manifest = { photos: [], updated_at: null }; S.msg = "Couldn't load the published library (" + e.message + ")."; }
    S.added = await idbAll();
    draw();
  }
  global.PhotosModule = { render, refresh: () => { if (S.root && S.manifest) draw(); } };
})(globalThis);
