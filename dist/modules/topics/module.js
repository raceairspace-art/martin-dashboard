/* Topics section of the Photos & Topics tab (#/photos, alias #/photos-topics): the YouTube topics the TV's
   "New on YouTube" slide uses (data/youtube/topics.json -> data/youtube/videos.json).
   Each topic has a name, optional search words, and optional CHANNELS (names, @handles or channel links). A topic with channels
   is fetched from those channels only; search words are used only when no channel is named.
   STATIC PUBLIC SITE: edits here are saved in THIS browser only (localStorage). They reach the TV only after they are
   exported (they ride along in the Photos change set, or "Copy topic list" / "Download topics.json" here) and applied with
   python3 scripts/photos.py apply <file>, then published. Channel names are looked up (resolved to YouTube channel ids) when published. */
(function (global) {
  const LS = "martin-topics-local-v2";
  const TZ = "America/Los_Angeles";
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const S = { pub: null, vids: null, local: null, root: null, msg: "", editing: null };
  const blank = () => ({ enabled: {}, removed: [], added: [], order: [], edits: {} });
  function loadLocal() {
    try { const o = JSON.parse(localStorage.getItem(LS) || "null"); if (o && typeof o === "object") return Object.assign(blank(), o); } catch (e) {}
    return blank();
  }
  function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(S.local)); } catch (e) { S.msg = "Could not save in this browser."; } }
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "topic";
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9@]+/g, "");
  const splitCh = (txt) => { const seen = {}, out = []; String(txt || "").split(/[,\n;]+/).map((x) => x.trim()).filter(Boolean).forEach((x) => { const k = norm(x); if (!seen[k]) { seen[k] = 1; out.push(x); } }); return out; };
  const todayLA = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const dayLA = (s) => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleDateString("en-CA", { timeZone: TZ }); };

  function rows() {
    const L = S.local, list = [];
    ((S.pub && S.pub.topics) || []).forEach((t) => {
      const e = L.edits[t.id] || {};
      list.push({ id: t.id, t, kind: "pub", pubEnabled: t.enabled !== false, enabled: L.enabled[t.id] != null ? L.enabled[t.id] : t.enabled !== false, removed: L.removed.indexOf(t.id) >= 0,
        search: e.search != null ? e.search : (t.search || t.name), chNames: e.channels != null ? e.channels : (t.channels || []).map((c) => c.name) });
    });
    L.added.forEach((a) => list.push({ id: a.id, t: { id: a.id, name: a.name, channels: [] }, kind: "local", enabled: L.enabled[a.id] != null ? L.enabled[a.id] : true, removed: false,
      search: (L.edits[a.id] && L.edits[a.id].search != null) ? L.edits[a.id].search : (a.search || a.name), chNames: (L.edits[a.id] && L.edits[a.id].channels != null) ? L.edits[a.id].channels : (a.channels || []) }));
    const pos = {}; L.order.forEach((id, i) => { pos[id] = i; });
    return list.filter((x) => pos[x.id] != null).sort((a, b) => pos[a.id] - pos[b.id]).concat(list.filter((x) => pos[x.id] == null));
  }
  // Channel names -> channel objects: a name already on the published topic keeps its id; a new one is sent as typed and is looked up when published.
  function chObjs(x) {
    const known = {}; (x.t.channels || []).forEach((c) => { known[norm(c.name)] = c; });
    return x.chNames.map((n) => known[norm(n)] ? Object.assign({}, known[norm(n)]) : { name: n, ref: n });
  }
  function desired() {
    return rows().filter((x) => !x.removed).map((x) => Object.assign({}, x.t, { enabled: !!x.enabled, search: x.search || x.t.name, channels: chObjs(x) }));
  }
  const sig = (t) => [t.id, t.name, t.enabled !== false, (t.search || t.name || "").trim(), (t.channels || []).map((c) => norm(c.name) + "|" + (c.id || ""))];
  function dirty() {
    const pub = ((S.pub && S.pub.topics) || []).map(sig);
    return JSON.stringify(desired().map(sig)) !== JSON.stringify(pub);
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
  const payload = () => JSON.stringify(Object.assign({ generated_at: new Date().toISOString(), note: "Made on the Photos & Topics tab. Apply with: python3 scripts/photos.py apply <this file>, then publish. Channel names without an id are looked up when published. Nothing is on the TV until then." }, changeSet() || { topics: desired() }), null, 2);

  function chStatus(topicId, c) {
    const rows_ = (S.vids && S.vids.channels) || [];
    return rows_.find((r) => r.topic === topicId && ((c.id && r.id === c.id) || norm(r.name) === norm(c.name)));
  }
  function chChip(x, name) {
    const known = (x.t.channels || []).find((c) => norm(c.name) === norm(name));
    if (!known) return '<span class="tp-ch new" title="Looked up on YouTube when this is published">' + esc(name) + " · to be looked up</span>";
    const st = chStatus(x.id, known), bad = ((S.vids && S.vids.unresolved_channels) || []).some((u) => norm(u.channel) === norm(known.name));
    if (!known.id) return '<span class="tp-ch bad">' + esc(known.name) + (bad ? " · not found on YouTube" : " · not looked up yet") + "</span>";
    const today = st && st.latest_published && dayLA(st.latest_published) === todayLA();
    return '<span class="tp-ch' + (today ? " today" : "") + '">' + esc(known.name) + (today ? " · new video today" : "") + "</span>";
  }

  function draw() {
    const root = S.root; if (!root) return;
    const it = rows(), d = dirty();
    const counts = {}; ((S.vids && S.vids.videos) || []).forEach((v) => { counts[v.topic] = (counts[v.topic] || 0) + 1; });
    const onTv = ((S.pub && S.pub.topics) || []).filter((t) => t.enabled !== false).length;
    const list = it.map((x, i) => {
      const t = x.t;
      const badge = x.kind === "local" ? '<span class="ph-badge local">This browser only</span>' : x.removed ? '<span class="ph-badge rm">Marked for removal</span>' : !x.enabled ? '<span class="ph-badge off">Off</span>' : x.pubEnabled ? '<span class="ph-badge live">On the TV</span>' : '<span class="ph-badge local">Will show once published</span>';
      const n = counts[t.id] || 0;
      const chLine = x.chNames.length
        ? '<div class="tp-chs"><span class="tp-lbl">Channels only:</span> ' + x.chNames.map((c) => chChip(x, c)).join(" ") + "</div>"
        : '<div class="tp-src">No channels named: uses YouTube search for “' + esc(x.search || t.name) + "”</div>";
      const src2 = x.chNames.length && x.search && x.search !== t.name ? '<div class="tp-src">Search words “' + esc(x.search) + "” are kept but not used while channels are named.</div>" : "";
      const editor = S.editing === x.id && !x.removed
        ? '<form class="tp-edit" data-id="' + esc(x.id) + '" autocomplete="off"><label>Channels <input name="echannels" value="' + esc(x.chNames.join(", ")) + '" placeholder="Channel names, @handles or links, separated by commas" /></label>' +
          '<label>Search words <input name="esearch" value="' + esc(x.search || "") + '" placeholder="Used only if no channel is named" /></label>' +
          '<button type="submit" class="ph-btn primary">Save</button><button type="button" class="ph-btn" data-t="cancel">Cancel</button></form>' : "";
      return '<div class="tp-row' + (x.removed ? " is-removed" : !x.enabled ? " is-off" : "") + '" data-id="' + esc(x.id) + '">' +
        '<div class="tp-main"><div class="tp-name">' + esc(t.name) + " " + badge + "</div>" + chLine + src2 +
        (x.kind === "pub" && x.pubEnabled ? '<div class="tp-src"><b>' + n + "</b> video" + (n === 1 ? "" : "s") + " on the TV now</div>" : "") + editor + "</div>" +
        '<div class="ph-actions tp-actions"><button type="button" data-t="up"' + (i === 0 ? " disabled" : "") + ' title="Move earlier">▲</button><button type="button" data-t="down"' + (i === it.length - 1 ? " disabled" : "") + ' title="Move later">▼</button>' +
        (x.removed ? '<button type="button" data-t="undo">Undo remove</button>' : '<button type="button" data-t="edit">Edit channels</button><button type="button" data-t="toggle">' + (x.enabled ? "Turn off" : "Turn on") + '</button><button type="button" class="danger" data-t="remove">Remove</button>') + "</div></div>";
    }).join("");
    const todayN = ((S.vids && S.vids.channels) || []).filter((c) => c.latest_published && dayLA(c.latest_published) === todayLA()).length;
    root.innerHTML =
      '<div class="ph-bar"><div class="ph-count"><b>' + onTv + "</b> topic" + (onTv === 1 ? "" : "s") + " on the TV’s “New on YouTube” slide" +
      (S.vids && S.vids.generated_at ? " · list updated " + esc(new Date(S.vids.generated_at).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) + " PT" : "") +
      (S.vids && S.vids.channels ? " · <b>" + todayN + "</b> of " + S.vids.channels.length + " channels posted today" : "") + "</div>" +
      '<div class="ph-bar-actions"><button type="button" class="ph-btn" data-tb="copy"' + (d ? "" : " disabled") + '>Copy topic list</button><button type="button" class="ph-btn" data-tb="json"' + (d ? "" : " disabled") + '>Download topics.json</button><button type="button" class="ph-btn quiet" data-tb="reset"' + (d ? "" : " disabled") + ">Discard topic changes</button></div></div>" +
      '<form class="tp-add" autocomplete="off"><input name="tname" maxlength="40" placeholder="New topic, e.g. Paramotor" required /><input name="tchannels" maxlength="300" class="wide" placeholder="Channel names, @handles or links (optional, comma-separated)" /><input name="tsearch" maxlength="60" placeholder="Search words (optional)" /><button type="submit" class="ph-btn primary">+ Add topic</button></form>' +
      '<p class="tp-help"><b>Channels:</b> type a channel name, an @handle or a channel link. A topic with channels shows only the newest uploads from those channels, and the TV marks a video <b>New today</b> when it was posted today (Pacific time). Search words are used only when no channel is named. Channels are looked up on YouTube when the change is published; a name that can’t be found is reported, never guessed.</p>' +
      '<div class="ph-status' + (d ? " dirty" : "") + '">' + (d ? "Unpublished topic changes in this browser. They are also included in the Photos change set below." : "No local topic changes. This matches what the TV is set to show.") + (S.msg ? " " + esc(S.msg) : "") + "</div>" +
      (it.length ? '<div class="tp-list">' + list + "</div>" : '<p class="empty-state">No topics yet.</p>') +
      '<p class="ph-foot">Published topics: <code>data/youtube/topics.json</code>. The slide shows about ' + esc((S.pub && S.pub.settings && S.pub.settings.total) || 9) + ' of the newest uploads (last ' + esc((S.pub && S.pub.settings && S.pub.settings.max_age_days) || 21) + " days), split across the topics that are on.</p>";
    S.msg = "";
  }

  async function render(root) {
    S.root = root; S.local = loadLocal(); S.editing = null;
    if (!root.dataset.bound) {
      root.dataset.bound = "1";
      root.addEventListener("submit", (e) => {
        e.preventDefault();
        const f = e.target;
        if (f.classList.contains("tp-add")) {
          const name = f.elements.tname.value.trim().replace(/\s+/g, " "), search = f.elements.tsearch.value.trim(), channels = splitCh(f.elements.tchannels.value);
          if (!name) return;
          const ids = rows().map((x) => x.id); let id = slug(name), k = 2; while (ids.indexOf(id) >= 0) id = slug(name) + "-" + k++;
          S.local.added.push({ id, name, search: search || name, channels }); saveLocal(); S.msg = "“" + name + "” added in this browser."; changed();
        } else if (f.classList.contains("tp-edit")) {
          const id = f.dataset.id, x = rows().find((r) => r.id === id); if (!x) return;
          const ch = splitCh(f.elements.echannels.value), search = f.elements.esearch.value.trim();
          S.local.edits[id] = { channels: ch, search: search || x.t.name }; S.editing = null; saveLocal(); S.msg = "Channels updated in this browser."; changed();
        }
      });
      root.addEventListener("click", async (e) => {
        const tb = e.target.closest("[data-tb]");
        if (tb && !tb.disabled) {
          const k = tb.dataset.tb;
          if (k === "json") download(payload(), "topic-changes-" + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "") + ".json");
          else if (k === "copy") { try { await navigator.clipboard.writeText(payload()); S.msg = "Topic list copied."; } catch (err) { S.msg = "Copy was blocked; use Download instead."; } draw(); }
          else if (k === "reset" && confirm("Discard topic changes made in this browser?")) { S.local = blank(); saveLocal(); S.editing = null; S.msg = "Topic changes discarded."; changed(); }
          return;
        }
        const b = e.target.closest("[data-t]"); if (!b || b.disabled) return;
        const a = b.dataset.t;
        if (a === "cancel") { S.editing = null; return draw(); }
        const id = b.closest(".tp-row").dataset.id, x = rows().find((r) => r.id === id); if (!x) return;
        if (a === "up") return move(id, -1);
        if (a === "down") return move(id, 1);
        if (a === "edit") { S.editing = id; return draw(); }
        if (a === "toggle") S.local.enabled[id] = !x.enabled;
        else if (a === "undo") S.local.removed = S.local.removed.filter((r) => r !== id);
        else if (a === "remove") {
          if (x.kind === "local") { S.local.added = S.local.added.filter((r) => r.id !== id); delete S.local.enabled[id]; delete S.local.edits[id]; S.local.order = S.local.order.filter((o) => o !== id); }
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
