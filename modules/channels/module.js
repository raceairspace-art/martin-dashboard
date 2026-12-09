/* YouTube channel list on the Photos & Channels tab (#/photos, aliases #/photos-channels, #/photos-topics).
   A plain list of channels the TV's "New on YouTube" slide watches (data/youtube/channels.json -> data/youtube/videos.json).
   No topics, no search words: the newest upload of each listed channel counts, and the slide marks channels that posted today.
   STATIC PUBLIC SITE: edits here are saved in THIS browser only (localStorage). They reach the TV only after they are exported
   (they ride along in the Photos change set, or "Copy channel list" / "Download channels.json" here), applied with
   python3 scripts/photos.py apply <file>, and published. Channel names/handles/links are looked up (channel id) when published. */
(function (global) {
  const LS = "martin-channels-local-v1";
  const TZ = "America/Los_Angeles";
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const S = { pub: null, vids: null, local: null, root: null, msg: "" };
  const blank = () => ({ removed: [], added: [] });
  function loadLocal() {
    try { const o = JSON.parse(localStorage.getItem(LS) || "null"); if (o && typeof o === "object") return Object.assign(blank(), o); } catch (e) {}
    return blank();
  }
  function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(S.local)); } catch (e) { S.msg = "Could not save in this browser."; } }
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9@]+/g, "");
  const splitCh = (txt) => { const seen = {}, out = []; String(txt || "").split(/[,\n;]+/).map((x) => x.trim()).filter(Boolean).forEach((x) => { const k = norm(x); if (!seen[k]) { seen[k] = 1; out.push(x); } }); return out; };
  const todayLA = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const dayLA = (s) => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleDateString("en-CA", { timeZone: TZ }); };
  const idKey = (c) => c.id || "n:" + norm(c.name);

  function rows() {
    const L = S.local, list = [];
    ((S.pub && S.pub.channels) || []).forEach((c) => list.push({ key: idKey(c), c, kind: "pub", removed: L.removed.indexOf(idKey(c)) >= 0 }));
    L.added.forEach((a) => { const dup = list.some((x) => norm(x.c.name) === norm(a) ); if (!dup) list.push({ key: "n:" + norm(a), c: { name: a, ref: a }, kind: "local", removed: false }); });
    return list;
  }
  const desired = () => rows().filter((x) => !x.removed).map((x) => (x.c.id ? { name: x.c.name, id: x.c.id } : { name: x.c.name, ref: x.c.ref || x.c.name }));
  const sig = (list) => list.map((c) => c.id || "n:" + norm(c.name));
  const dirty = () => JSON.stringify(sig(desired())) !== JSON.stringify(sig((S.pub && S.pub.channels) || []));
  function changeSet() { return S.pub && dirty() ? { channels: desired(), base_channels_updated_at: S.pub.updated_at || null } : null; }
  function changed() { draw(); if (global.PhotosModule && PhotosModule.refresh) PhotosModule.refresh(); }
  function download(text, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
  const payload = () => JSON.stringify(Object.assign({ generated_at: new Date().toISOString(), note: "Made on the Photos & Channels tab. Apply with: python3 scripts/photos.py apply <this file>, then publish. 'channels' is the full new channel list; entries without an id are looked up on YouTube when published. Nothing is on the TV until then." }, changeSet() || { channels: desired() }), null, 2);

  const stat = (c) => ((S.vids && S.vids.channels) || []).find((r) => (c.id && r.id === c.id) || norm(r.name) === norm(c.name));
  function ago(s) { const m = (Date.now() - new Date(s).getTime()) / 60000; return m < 60 ? "just now" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; }
  function latest(x) {
    if (x.kind === "local") return '<span class="tp-ch new">New: looked up on YouTube when this is published</span>';
    const st = stat(x.c), bad = ((S.vids && S.vids.unresolved_channels) || []).some((u) => norm(u.channel) === norm(x.c.name));
    if (!x.c.id) return '<span class="tp-ch bad">' + (bad ? "Not found on YouTube" : "Not looked up yet") + "</span>";
    if (!st || !st.latest_published) return '<span class="tp-sub">' + esc((st && st.note) || "No upload info in the last list") + "</span>";
    const today = dayLA(st.latest_published) === todayLA();
    const when = new Date(st.latest_published).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    return (today ? '<span class="tp-ch today">New today</span> ' : "") + '<a class="tp-lv" href="' + esc(st.latest_url) + '" target="_blank" rel="noopener">' + esc(st.latest_title) + '</a> <span class="tp-sub">· ' + esc(when) + " PT · " + esc(ago(st.latest_published)) + "</span>";
  }

  function draw() {
    const root = S.root; if (!root) return;
    const it = rows(), d = dirty();
    const live = it.filter((x) => !x.removed);
    const todayN = live.filter((x) => { const st = x.kind === "pub" && stat(x.c); return st && st.latest_published && dayLA(st.latest_published) === todayLA(); }).length;
    const list = it.map((x) => '<div class="tp-row' + (x.removed ? " is-removed" : "") + '" data-key="' + esc(x.key) + '"><div class="tp-main"><div class="tp-name">' + esc(x.c.name) +
      (x.kind === "local" ? ' <span class="ph-badge local">This browser only</span>' : x.removed ? ' <span class="ph-badge rm">Marked for removal</span>' : "") + "</div>" +
      '<div class="tp-chs">' + latest(x) + "</div></div>" +
      '<div class="ph-actions tp-actions">' + (x.removed ? '<button type="button" data-c="undo">Undo remove</button>' : '<button type="button" class="danger" data-c="remove">Remove</button>') + "</div></div>").join("");
    root.innerHTML =
      '<div class="ph-bar"><div class="ph-count"><b>' + live.length + "</b> channels watched" + (S.vids && S.vids.generated_at ? " · list updated " + esc(new Date(S.vids.generated_at).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) + " PT" : "") +
      (S.vids && S.vids.channels ? " · <b>" + todayN + "</b> posted today" : "") + "</div>" +
      '<div class="ph-bar-actions"><button type="button" class="ph-btn" data-cb="copy"' + (d ? "" : " disabled") + '>Copy channel list</button><button type="button" class="ph-btn" data-cb="json"' + (d ? "" : " disabled") + '>Download channels.json</button><button type="button" class="ph-btn quiet" data-cb="reset"' + (d ? "" : " disabled") + ">Discard channel changes</button></div></div>" +
      '<form class="tp-add" autocomplete="off"><input name="cname" class="wide" maxlength="300" placeholder="Add a channel: name, @handle or link (several can be separated by commas)" required /><button type="submit" class="ph-btn primary">+ Add channel</button></form>' +
      '<p class="tp-help">A plain list of YouTube channels to watch. The TV shows the newest uploads from these channels, marks videos posted today (Pacific time) as <b>New today</b>, and counts how many channels posted today. No topics or search words. A channel name is looked up on YouTube when the change is published; a name that can’t be found is reported, never guessed.</p>' +
      '<div class="ph-status' + (d ? " dirty" : "") + '">' + (d ? "Unpublished channel changes in this browser. They are also included in the Photos change set below." : "No local channel changes. This matches what the TV is set to watch.") + (S.msg ? " " + esc(S.msg) : "") + "</div>" +
      (it.length ? '<div class="tp-list">' + list + "</div>" : '<p class="empty-state">No channels yet.</p>') +
      '<p class="ph-foot">Published list: <code>data/youtube/channels.json</code>. The slide shows the newest ' + esc((S.pub && S.pub.settings && S.pub.settings.total) || 9) + " videos from these channels (uploads from the last " + esc((S.pub && S.pub.settings && S.pub.settings.max_age_days) || 14) + " days).</p>";
    S.msg = "";
  }

  async function render(root) {
    S.root = root; S.local = loadLocal();
    if (!root.dataset.bound) {
      root.dataset.bound = "1";
      root.addEventListener("submit", (e) => {
        e.preventDefault();
        const names = splitCh(e.target.elements.cname.value); if (!names.length) return;
        names.forEach((n) => { if (S.local.added.every((a) => norm(a) !== norm(n))) S.local.added.push(n); });
        saveLocal(); S.msg = names.length + " channel" + (names.length > 1 ? "s" : "") + " added in this browser."; changed();
      });
      root.addEventListener("click", async (e) => {
        const tb = e.target.closest("[data-cb]");
        if (tb && !tb.disabled) {
          const k = tb.dataset.cb;
          if (k === "json") download(payload(), "channel-changes-" + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "") + ".json");
          else if (k === "copy") { try { await navigator.clipboard.writeText(payload()); S.msg = "Channel list copied."; } catch (err) { S.msg = "Copy was blocked; use Download instead."; } draw(); }
          else if (k === "reset" && confirm("Discard channel changes made in this browser?")) { S.local = blank(); saveLocal(); S.msg = "Channel changes discarded."; changed(); }
          return;
        }
        const b = e.target.closest("[data-c]"); if (!b) return;
        const key = b.closest(".tp-row").dataset.key, x = rows().find((r) => r.key === key); if (!x) return;
        if (b.dataset.c === "undo") S.local.removed = S.local.removed.filter((r) => r !== key);
        else if (x.kind === "local") S.local.added = S.local.added.filter((a) => norm(a) !== norm(x.c.name));
        else if (S.local.removed.indexOf(key) < 0) S.local.removed.push(key);
        saveLocal(); changed();
      });
    }
    root.innerHTML = '<p class="empty-state">Loading channels…</p>';
    const get = (u) => fetch(u + "?t=" + Date.now(), { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    const [p, v] = await Promise.allSettled([get("data/youtube/channels.json"), get("data/youtube/videos.json")]);
    S.pub = p.status === "fulfilled" ? p.value : { channels: [] };
    S.vids = v.status === "fulfilled" ? v.value : null;
    if (p.status !== "fulfilled") S.msg = "Couldn't load the published channel list.";
    draw();
    if (global.PhotosModule && PhotosModule.refresh) PhotosModule.refresh();
  }
  global.ChannelsModule = { render, changeSet };
})(globalThis);
