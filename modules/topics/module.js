/* Topics section of the Photos & Topics tab (#/photos, alias #/photos-topics): the YouTube topics the TV's
   "New on YouTube" slide uses (data/youtube/topics.json -> data/youtube/videos.json).
   STATIC PUBLIC SITE: edits here are saved in THIS browser only (localStorage). They reach the TV only after they are
   exported (they ride along in the Photos change set, or "Copy topic list" / "Download topics.json" here) and applied with
   python3 scripts/photos.py apply <file>, then published. */
(function (global) {
  const LS = "martin-topics-local-v1";
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const S = { pub: null, vids: null, local: null, root: null, msg: "" };
  const blank = () => ({ enabled: {}, removed: [], added: [], order: [] });
  function loadLocal() {
    try { const o = JSON.parse(localStorage.getItem(LS) || "null"); if (o && typeof o === "object") return Object.assign(blank(), o); } catch (e) {}
    return blank();
  }
  function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(S.local)); } catch (e) { S.msg = "Could not save in this browser."; } }
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "topic";

  function rows() {
    const L = S.local, list = [];
    ((S.pub && S.pub.topics) || []).forEach((t) => list.push({ id: t.id, t, kind: "pub", pubEnabled: t.enabled !== false, enabled: L.enabled[t.id] != null ? L.enabled[t.id] : t.enabled !== false, removed: L.removed.indexOf(t.id) >= 0 }));
    L.added.forEach((a) => list.push({ id: a.id, t: { id: a.id, name: a.name, search: a.search || a.name, channels: [] }, kind: "local", enabled: L.enabled[a.id] != null ? L.enabled[a.id] : true, removed: false }));
    const pos = {}; L.order.forEach((id, i) => { pos[id] = i; });
    return list.filter((x) => pos[x.id] != null).sort((a, b) => pos[a.id] - pos[b.id]).concat(list.filter((x) => pos[x.id] == null));
  }
  // Full desired topic list (what scripts/photos.py apply writes to data/youtube/topics.json).
  function desired() {
    return rows().filter((x) => !x.removed).map((x) => Object.assign({}, x.t, { enabled: !!x.enabled }));
  }
  function dirty() {
    const pub = ((S.pub && S.pub.topics) || []).map((t) => [t.id, t.enabled !== false]);
    return JSON.stringify(desired().map((t) => [t.id, t.enabled])) !== JSON.stringify(pub);
  }
  function changeSet() {
    if (!S.pub || !dirty()) return null;
    return { topics: desired(), base_topics_updated_at: S.pub.updated_at || null };
  }
  function move(id, dir) {
    const ids = rows().map((x) => x.id), i = ids.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]); S.local.order = ids; saveLocal(); changed();
  }
  function changed() { draw(); if (global.PhotosModule && PhotosModule.refresh) PhotosModule.refresh(); }
  function download(text, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
  const payload = () => JSON.stringify(Object.assign({ generated_at: new Date().toISOString(), note: "Made on the Photos & Topics tab. Apply with: python3 scripts/photos.py apply <this file>, then publish. Nothing is on the TV until then." }, changeSet() || { topics: desired() }), null, 2);

  function draw() {
    const root = S.root; if (!root) return;
    const it = rows(), d = dirty();
    const counts = {}; ((S.vids && S.vids.videos) || []).forEach((v) => { counts[v.topic] = (counts[v.topic] || 0) + 1; });
    const onTv = ((S.pub && S.pub.topics) || []).filter((t) => t.enabled !== false).length;
    const list = it.map((x, i) => {
      const t = x.t, ch = (t.channels || []).map((c) => c.name);
      const badge = x.kind === "local" ? '<span class="ph-badge local">This browser only</span>' : x.removed ? '<span class="ph-badge rm">Marked for removal</span>' : !x.enabled ? '<span class="ph-badge off">Off</span>' : x.pubEnabled ? '<span class="ph-badge live">On the TV</span>' : '<span class="ph-badge local">Will show once published</span>';
      const n = counts[t.id] || 0;
      return '<div class="tp-row' + (x.removed ? " is-removed" : !x.enabled ? " is-off" : "") + '" data-id="' + esc(x.id) + '">' +
        '<div class="tp-main"><div class="tp-name">' + esc(t.name) + " " + badge + "</div>" +
        '<div class="tp-src">' + (ch.length ? "Channels: " + esc(ch.join(", ")) + " · plus " : "") + 'YouTube search “' + esc(t.search || t.name) + '” if needed' +
        (x.kind === "pub" && x.pubEnabled ? " · <b>" + n + "</b> video" + (n === 1 ? "" : "s") + " on the TV now" : "") + "</div></div>" +
        '<div class="ph-actions tp-actions"><button type="button" data-t="up"' + (i === 0 ? " disabled" : "") + ' title="Move earlier">▲</button><button type="button" data-t="down"' + (i === it.length - 1 ? " disabled" : "") + ' title="Move later">▼</button>' +
        (x.removed ? '<button type="button" data-t="undo">Undo remove</button>' : '<button type="button" data-t="toggle">' + (x.enabled ? "Turn off" : "Turn on") + '</button><button type="button" class="danger" data-t="remove">Remove</button>') + "</div></div>";
    }).join("");
    root.innerHTML =
      '<div class="ph-bar"><div class="ph-count"><b>' + onTv + "</b> topic" + (onTv === 1 ? "" : "s") + " on the TV’s “New on YouTube” slide" +
      (S.vids && S.vids.generated_at ? " · list updated " + esc(new Date(S.vids.generated_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) + " PT" : "") + "</div>" +
      '<div class="ph-bar-actions"><button type="button" class="ph-btn" data-tb="copy"' + (d ? "" : " disabled") + '>Copy topic list</button><button type="button" class="ph-btn" data-tb="json"' + (d ? "" : " disabled") + '>Download topics.json</button><button type="button" class="ph-btn quiet" data-tb="reset"' + (d ? "" : " disabled") + ">Discard topic changes</button></div></div>" +
      '<form class="tp-add" autocomplete="off"><input name="tname" maxlength="40" placeholder="New topic, e.g. Paramotor" required /><input name="tsearch" maxlength="60" placeholder="Search words (optional)" /><button type="submit" class="ph-btn primary">+ Add topic</button></form>' +
      '<div class="ph-status' + (d ? " dirty" : "") + '">' + (d ? "Unpublished topic changes in this browser. They are also included in the Photos change set below." : "No local topic changes. This matches what the TV is set to show.") + (S.msg ? " " + esc(S.msg) : "") + "</div>" +
      (it.length ? '<div class="tp-list">' + list + "</div>" : '<p class="empty-state">No topics yet.</p>') +
      '<p class="ph-foot">Published topics: <code>data/youtube/topics.json</code>. The slide shows about ' + esc((S.pub && S.pub.settings && S.pub.settings.total) || 9) + ' of the newest uploads (last ' + esc((S.pub && S.pub.settings && S.pub.settings.max_age_days) || 21) + " days), split across the topics that are on. New topics use YouTube search for recent uploads; channels can be added when they are published.</p>";
    S.msg = "";
  }

  async function render(root) {
    S.root = root; S.local = loadLocal();
    if (!root.dataset.bound) {
      root.dataset.bound = "1";
      root.addEventListener("submit", (e) => {
        e.preventDefault();
        const f = e.target, name = f.elements.tname.value.trim().replace(/\s+/g, " "), search = f.elements.tsearch.value.trim();
        if (!name) return;
        const ids = rows().map((x) => x.id); let id = slug(name), k = 2; while (ids.indexOf(id) >= 0) id = slug(name) + "-" + k++;
        S.local.added.push({ id, name, search: search || name }); saveLocal(); S.msg = "“" + name + "” added in this browser."; changed();
      });
      root.addEventListener("click", async (e) => {
        const tb = e.target.closest("[data-tb]");
        if (tb && !tb.disabled) {
          const k = tb.dataset.tb;
          if (k === "json") download(payload(), "topic-changes-" + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "") + ".json");
          else if (k === "copy") { try { await navigator.clipboard.writeText(payload()); S.msg = "Topic list copied."; } catch (err) { S.msg = "Copy was blocked; use Download instead."; } draw(); }
          else if (k === "reset" && confirm("Discard topic changes made in this browser?")) { S.local = blank(); saveLocal(); S.msg = "Topic changes discarded."; changed(); }
          return;
        }
        const b = e.target.closest("[data-t]"); if (!b || b.disabled) return;
        const id = b.closest(".tp-row").dataset.id, x = rows().find((r) => r.id === id); if (!x) return;
        const a = b.dataset.t;
        if (a === "up") return move(id, -1);
        if (a === "down") return move(id, 1);
        if (a === "toggle") S.local.enabled[id] = !x.enabled;
        else if (a === "undo") S.local.removed = S.local.removed.filter((r) => r !== id);
        else if (a === "remove") {
          if (x.kind === "local") { S.local.added = S.local.added.filter((r) => r.id !== id); delete S.local.enabled[id]; S.local.order = S.local.order.filter((o) => o !== id); }
          else if (S.local.removed.indexOf(id) < 0) S.local.removed.push(id);
        }
        saveLocal(); changed();
      });
    }
    root.innerHTML = '<p class="empty-state">Loading topics…</p>';
    const get = (u) => fetch(u + "?t=" + Date.now(), { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    const [p, v] = await Promise.allSettled([get("data/youtube/topics.json"), get("data/youtube/videos.json")]);
    S.pub = p.status === "fulfilled" ? p.value : { topics: [] };
    S.vids = v.status === "fulfilled" ? v.value : null;
    if (p.status !== "fulfilled") S.msg = "Couldn't load the published topics.";
    draw();
    if (global.PhotosModule && PhotosModule.refresh) PhotosModule.refresh();
  }
  global.TopicsModule = { render, changeSet };
})(globalThis);
