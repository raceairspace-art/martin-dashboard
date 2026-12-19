/* Martin Dashboard: TV home display (kiosk.html).
   Data-driven: reads the SAME published files the dashboard tabs use, every refresh, no kiosk dataset:
     data/marketplace/golf-companions.json   (Marketplace golf gear, top 10 by rank)
     data/marketplace/vehicle-flips.json     (Marketplace Vehicles, top10 order)
     data/weather/forecast.json              (Gordon's published ratings, shown as given)
     data/calendar/events.json               (titles + dates only; already filtered at ingest)
     data/black-friday/deals.json            (live deals with a price + hosted image)
     data/photos/manifest.json               (personal photo library; enabled photos are mixed between the slides above)
     data/youtube/videos.json                (newest uploads from the channel list in data/youtube/channels.json; made by
                                              scripts/fetch_youtube.py at publish time; see YOUTUBE.md for the twice-daily Action)
     News: ABC News (national) + NYT World RSS, fetched live by the browser each time the news slide opens (3-min cache)
     Bitcoin: CoinGecko / Coinbase + Bitcoin.com News RSS, fetched live (same sources as the Bitcoin tab)
   Files are re-fetched every 15 min (applied between cycles) and the page reloads every 6 h, so a daily
   publish reaches the TV automatically. Training and the paused EV/SUV car search are never read. */
(function () {
  "use strict";
  const TZ = "America/Los_Angeles";
  const DATA_REFRESH_MS = 15 * 60 * 1000;
  const PAGE_RELOAD_MS = 6 * 60 * 60 * 1000;
  const TRANSITIONS = ["fade", "slide", "zoom", "rise"];
  // Defensive: titles held back from public pages (ingest already removes them).
  const HELD_BACK = [/CES 2027 AI MeetUp/i, /Personal Agents/i];
  const params = new URLSearchParams(location.search);
  const HOLD = params.get("slide"); // e.g. ?slide=weather, ?slide=youtube or ?slide=news keeps one slide (setup/screenshots)

  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const $ = (id) => document.getElementById(id);
  function usd(v, dec) {
    if (v == null || v === "") return "";
    if (typeof v !== "number") return String(v);
    const d = dec != null ? dec : v % 1 ? 2 : 0;
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const pdate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null; };
  const todayISO = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const fmtDay = (d, o) => d.toLocaleDateString("en-US", o);
  const fmtStamp = (s) => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"; };
  const chunk = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };
  // Split into the fewest slides of at most n, sizes as even as possible (10 -> 4,3,3).
  const chunkEven = (a, n) => { const k = Math.ceil(a.length / n), out = []; let i = 0; for (let j = 0; j < k; j++) { const sz = Math.ceil((a.length - i) / (k - j)); out.push(a.slice(i, i + sz)); i += sz; } return out; };

  /* ---------- stage scaling ---------- */
  function fit() {
    const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    const st = $("stage");
    st.style.transform = "scale(" + s + ")";
    st.style.left = (window.innerWidth - 1920 * s) / 2 + "px";
    st.style.top = (window.innerHeight - 1080 * s) / 2 + "px";
  }
  window.addEventListener("resize", fit);

  function tick() {
    const n = new Date();
    $("k-time").textContent = n.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
    $("k-date").textContent = n.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });
  }

  /* ---------- data ---------- */
  async function getJson(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 15000);
    try {
      const r = await fetch(url, { cache: "no-store", signal: ctl.signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  async function getText(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 15000);
    try {
      const r = await fetch(url, { cache: "no-store", signal: ctl.signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.text();
    } finally { clearTimeout(t); }
  }
  const FILES = {
    golf: "data/marketplace/golf-companions.json",
    // guitars: "data/marketplace/guitars.json",  // Electric Guitars removed 2026-12-13 (Michael)
    vehicles: "data/marketplace/vehicle-flips.json",
    weather: "data/weather/forecast.json",
    calendar: "data/calendar/events.json",
    deals: "data/black-friday/deals.json",
    photos: "data/photos/manifest.json",
    youtube: "data/youtube/videos.json",
  };
  let data = {};
  let loadedAt = 0;
  async function loadData() {
    const keys = Object.keys(FILES);
    const res = await Promise.allSettled(keys.map((k) => getJson(FILES[k] + "?t=" + Date.now())));
    const next = {};
    keys.forEach((k, i) => { next[k] = res[i].status === "fulfilled" ? res[i].value : null; });
    data = next;
    loadedAt = Date.now();
  }

  const btc = { at: 0, price: null, chart: null, news: null };
  async function loadBitcoin() {
    if (Date.now() - btc.at < 4 * 60 * 1000) return;
    btc.at = Date.now();
    const [p, c, n] = await Promise.allSettled([
      (async () => {
        try {
          const j = await getJson("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true&include_last_updated_at=true", 12000);
          const b = j && j.bitcoin; if (!b || !isFinite(b.usd)) throw new Error("no price");
          return { src: "CoinGecko", price: b.usd, change: b.usd_24h_change, mcap: b.usd_market_cap, vol: b.usd_24h_vol };
        } catch (e) {
          const s = await getJson("https://api.exchange.coinbase.com/products/BTC-USD/stats", 12000);
          const last = Number(s.last), open = Number(s.open); if (!isFinite(last)) throw new Error("no price");
          return { src: "Coinbase Exchange", price: last, change: isFinite(open) && open ? ((last - open) / open) * 100 : null, high: Number(s.high), low: Number(s.low) };
        }
      })(),
      (async () => {
        try {
          const j = await getJson("https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=7", 12000);
          const pts = (j.prices || []).filter((x) => Array.isArray(x) && isFinite(x[1])); if (pts.length < 2) throw new Error("no pts");
          return { src: "CoinGecko", pts };
        } catch (e) {
          const end = Math.floor(Date.now() / 1000), start = end - 3600 * 168;
          const k = await getJson("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600&start=" + new Date(start * 1000).toISOString() + "&end=" + new Date(end * 1000).toISOString(), 12000);
          const pts = (k || []).map((r) => [r[0] * 1000, r[4]]).sort((a, b) => a[0] - b[0]); if (pts.length < 2) throw new Error("no pts");
          return { src: "Coinbase Exchange", pts };
        }
      })(),
      (async () => {
        const xml = await getText("https://news.bitcoin.com/feed/", 12000);
        const doc = new DOMParser().parseFromString(xml, "application/xml");
        return Array.from(doc.querySelectorAll("item")).map((it) => ({
          title: ((it.querySelector("title") || {}).textContent || "").trim(),
          date: (it.querySelector("pubDate") || {}).textContent || "",
        })).filter((x) => x.title).slice(0, 5);
      })(),
    ]);
    // Keep the last good value if a refresh fails; never invent one.
    if (p.status === "fulfilled") btc.price = p.value; else if (!btc.price) btc.price = null;
    if (c.status === "fulfilled") btc.chart = c.value;
    if (n.status === "fulfilled") btc.news = n.value;
  }

  /* ---------- shared pieces ---------- */
  function photoHtml(src, alt, cls, mono) {
    return '<div class="k-photo ' + (cls || "") + '">' + (src
      ? '<img src="' + esc(src) + '" alt="' + esc(alt || "") + '" referrerpolicy="no-referrer" onerror="this.parentNode.innerHTML=\'<div class=k-ph>' + esc(mono || "") + '</div>\'" />'
      : '<div class="k-ph">' + esc(mono || "") + "</div>") + "</div>";
  }
  const monoOf = (t) => String(t || "?").replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const firstPhoto = (c) => (Array.isArray(c.photos) && c.photos[0]) || c.photo || null;
  const head = (title, sub) => '<div class="k-head"><h1 class="k-h1">' + title + '</h1><div class="k-sub">' + (sub || "") + "</div></div>";
  const empty = (title, msg) => head(title, "") + '<div class="k-empty">' + esc(msg) + "</div>";

  /* ---------- golf ---------- */
  const GOLF_CAT = { bag: "Bag", driver: "Driver", putter: "Putter", "woods/hybrids": "Wood / hybrid", "3-wood": "3-wood", "5-wood": "5-wood" };
  function golfTop() {
    const g = data.golf;
    if (!g || !Array.isArray(g.listings)) return [];
    /* Brand narrowing: only show_on_golf_cards listings (rank = scope_rank), never hidden_listings. */
    return g.listings.filter((l) => l.show_on_golf_cards !== false && l.bucket !== "hidden" && l.rank != null && l.status !== "sold" && l.status !== "removed")
      .sort((a, b) => a.rank - b.rank).slice(0, 10);
  }
  const golfDesc = (l) => String(l.notes || "").split(" | sweep:")[0].trim();
  function golfCard(l, hero, descOf) {
    const cat = l.display_category || l.category;
    const meta = [GOLF_CAT[cat] || cat, l.location].filter(Boolean).map(esc).join(" · ");
    const desc = (descOf || golfDesc)(l);
    const nb = window.MartinNewBadge ? MartinNewBadge.badgeHtml(l, true, "kiosk") : "";
    return '<div class="k-card ' + (hero ? "k-hero" : "k-mini") + '">' + photoHtml(firstPhoto(l), l.title, hero ? "kb" : "", monoOf(l.title)) + nb +
      '<span class="k-rank">#' + esc(l.rank) + "</span>" +
      '<div class="k-info">' +
      '<div class="k-row"><span class="k-price">' + esc(usd(l.price)) + '</span><span class="k-chip g-' + esc(l.grade) + '">' + esc(l.grade) + "</span></div>" +
      '<div class="k-title clamp2">' + esc(l.title) + "</div>" +
      '<div class="k-meta">' + meta + (l.condition && !/^unknown/i.test(l.condition) && hero ? " · " + esc(l.condition) : "") + "</div>" +
      (desc ? '<div class="k-desc ' + (hero ? "clamp3" : "clamp2") + '">' + esc(desc) + "</div>" : "") +
      "</div></div>";
  }
  function golfSlides() {
    const top = golfTop();
    const g = data.golf;
    if (!top.length) return [{ key: "golf", section: "Marketplace · Golf Gear", ms: 12000, html: () => empty("Golf Gear", "No golf gear listings in the current file.") }];
    const parts = chunkEven(top, 4);
    let start = 0;
    return parts.map((p) => { const a = start + 1; start += p.length; return {
      key: "golf", section: "Marketplace · Golf Gear", ms: 18000,
      html: () => head("Golf Gear <em>Top " + top.length + "</em>", "Maggie's ranked picks · " + a + "–" + (a + p.length - 1) + " of " + top.length + (g.updated_at ? "<br>Updated " + esc(fmtStamp(g.updated_at)) : "")) +
        '<div class="k-body k-feature">' + golfCard(p[0], true) + '<div class="k-stack k-stagger">' + p.slice(1).map((l) => golfCard(l, false)).join("") + "</div></div>",
    }; });
  }

  /* ---------- electric guitars (top 10 ranked, Maggie's order) ---------- */
  const GTR_SITE = { facebook: "Facebook", craigslist: "Craigslist", reverb: "Reverb", guitarcenter: "Guitar Center" };
  function guitarTop() {
    const g = data.guitars;
    if (!g || !Array.isArray(g.listings)) return [];
    return g.listings.filter((l) => l.ranked && l.rank != null && l.status !== "sold" && l.status !== "removed")
      .sort((a, b) => a.rank - b.rank).slice(0, 10)
      .map((l) => Object.assign({}, l, { location: [GTR_SITE[String(l.source || "").toLowerCase()] || l.source, l.location].filter(Boolean).join(" · ") }));
  }
  const guitarDesc = (l) => String(l.rationale || "").trim();
  function guitarSlides() {
    const top = guitarTop();
    const g = data.guitars;
    if (!top.length) return [];
    const parts = chunkEven(top, 4);
    let start = 0;
    return parts.map((p) => { const a = start + 1; start += p.length; return {
      key: "guitars", section: "Marketplace · Electric Guitars", ms: 18000,
      html: () => head("Electric Guitars <em>Top " + top.length + "</em>", "Maggie's ranked picks · " + a + "–" + (a + p.length - 1) + " of " + top.length + (g.updated_at ? "<br>Updated " + esc(fmtStamp(g.updated_at)) : "")) +
        '<div class="k-body k-feature">' + golfCard(p[0], true, guitarDesc) + '<div class="k-stack k-stagger">' + p.slice(1).map((l) => golfCard(l, false, guitarDesc)).join("") + "</div></div>",
    }; });
  }

  /* ---------- vehicles ---------- */
  const VEH_CAT = { car_truck: "Car / truck", motorcycle: "Motorcycle", atv_utv: "ATV / UTV", rv: "RV", trailer: "Trailer", boat: "Boat", pwc: "PWC" };
  function vehTop() {
    const v = data.vehicles;
    if (!v || !Array.isArray(v.listings)) return [];
    const byId = {}; v.listings.forEach((l) => { byId[l.id] = l; });
    const ids = Array.isArray(v.top10) && v.top10.length ? v.top10 : (v.ranked_overall || []).slice(0, 10);
    return ids.map((id, i) => byId[id] ? Object.assign({ _rank: byId[id].rank_overall || i + 1 }, byId[id]) : null).filter(Boolean);
  }
  function vehCard(l, hero) {
    const e = l.estimates || {};
    const meta = [VEH_CAT[l.category] || l.category, l.miles_from_las_vegas != null ? l.miles_from_las_vegas + " mi from Las Vegas" : null].filter(Boolean).map(esc).join(" · ");
    const roi = e.roi_pct != null ? e.roi_pct : l.roi_pct;
    const chips = (l.meets_25pct ? '<span class="k-chip meets">Meets 25% target</span>' : "") + (roi != null ? '<span class="k-chip est">ROI ' + esc(roi) + "% est.</span>" : "");
    let body;
    if (hero) {
      body = '<div class="k-est">' +
        "<div>Asking<b>" + esc(usd(l.price)) + "</b></div>" +
        "<div>Recon (est.)<b>" + esc(usd(e.recon_cost) || "—") + "</b></div>" +
        "<div>Resale (est.)<b>" + esc(usd(e.resale_price) || "—") + "</b></div>" +
        "<div>Net profit (est.)<b>" + esc(usd(e.net_profit) || "—") + "</b></div>" +
        "<div>ROI (est.)<b>" + (roi != null ? esc(roi) + "%" : "—") + "</b></div>" +
        "<div>Time to sell (est.)<b>" + (e.time_to_sell_days != null ? esc(e.time_to_sell_days) + " days" : "—") + "</b></div></div>" +
        (l.rationale ? '<div class="k-desc clamp2">' + esc(l.rationale) + "</div>" : "") +
        (l.photo_note ? '<div class="k-meta">Photo: ' + esc(l.photo_note) + "</div>" : "");
    } else {
      body = '<div class="k-meta">Net ' + esc(usd(e.net_profit) || "—") + " est. · resale " + esc(usd(e.resale_price) || "—") + " est.</div>" +
        (l.photo_note ? '<div class="k-meta clamp1">Photo: ' + esc(l.photo_note) + "</div>" : "");
    }
    const nb = window.MartinNewBadge ? MartinNewBadge.badgeHtml(l, true, "kiosk") : "";
    return '<div class="k-card ' + (hero ? "k-hero" : "k-mini") + '">' + photoHtml(firstPhoto(l), l.title, hero ? "kb" : "", monoOf((l.make || "") + " " + (l.model || l.title))) + nb +
      '<span class="k-rank">#' + esc(l._rank) + "</span>" +
      '<div class="k-info">' +
      '<div class="k-row"><span class="k-price">' + esc(usd(l.price)) + "</span>" + chips + "</div>" +
      '<div class="k-title clamp2">' + esc(l.title) + "</div>" +
      '<div class="k-meta">' + meta + "</div>" + body + "</div></div>";
  }
  function vehicleSlides() {
    const top = vehTop();
    const v = data.vehicles;
    if (!top.length) return [{ key: "vehicles", section: "Marketplace · Vehicles", ms: 12000, html: () => empty("Vehicle Flips", "No vehicle flip listings in the current file.") }];
    let start = 0;
    return chunkEven(top, 4).map((p) => { const a = start + 1; start += p.length; return {
      key: "vehicles", section: "Marketplace · Vehicles", ms: 20000,
      html: () => head("Vehicle Flips <em>Top " + top.length + "</em>", "Flip values are Maggie's estimates, not quotes · " + a + "–" + (a + p.length - 1) + " of " + top.length + (v.updated_at ? "<br>Updated " + esc(fmtStamp(v.updated_at)) : "")) +
        '<div class="k-body k-feature">' + vehCard(p[0], true) + '<div class="k-stack k-stagger">' + p.slice(1).map((l) => vehCard(l, false)).join("") + "</div></div>",
    }; });
  }

  /* ---------- weather (Gordon's ratings as published) ---------- */
  const ACTS = [["general_outdoors", "Outdoors"], ["lake", "Lake"], ["drones", "Drones"], ["rc_airplanes", "RC"], ["paramotor", "Paramotor"]];
  function weatherDays() {
    const w = data.weather;
    if (!w || !Array.isArray(w.days)) return [];
    const t = todayISO();
    return w.days.filter((d) => d.date >= t && d.headline && d.headline.rating);
  }
  function weatherSlide() {
    const w = data.weather;
    const days = weatherDays();
    if (!days.length) return { key: "weather", section: "Weather", ms: 12000, html: () => empty("Low-Wind Outlook", "No current forecast from Gordon.") };
    const t = todayISO();
    const gd = (w && w.gordon) || {};
    const picks = (gd.top_picks && gd.top_picks.dates || []).filter((x) => x >= t).map((x) => fmtDay(pdate(x), { weekday: "short", month: "numeric", day: "numeric" }));
    const today = days.find((d) => d.date === t);
    const bh = today && today.locations && today.locations.brian_head;
    const ski = days.map((d) => d.locations && d.locations.brian_head && d.locations.brian_head.ratings && d.locations.brian_head.ratings.skiing).filter(Boolean);
    const skiAll = ski.length && ski.every((r) => r === ski[0]) ? ski[0] : null;
    return {
      key: "weather", section: "Weather", ms: 20000,
      html: () => head("Low-Wind Outlook <em>· Las Vegas area</em>", "GoodWeatherGordon" + (gd.issued ? " · issued " + esc(gd.issued) : "") + (gd.window ? "<br>" + esc(gd.window) : "")) +
        '<div class="k-body"><div class="k-wx k-stagger">' + days.map((d) => {
          const h = d.headline, dt = pdate(d.date), ga = d.gordon_activities || {};
          return '<div class="k-day r-' + esc(h.rating) + (d.date === t ? " today" : "") + '">' +
            (d.top_pick_rank ? '<span class="k-star">★ Pick #' + esc(d.top_pick_rank) + "</span>" : "") +
            '<div class="k-dname">' + (d.date === t ? "Today" : fmtDay(dt, { weekday: "short" })) + '</div><div class="k-ddate">' + fmtDay(dt, { month: "short", day: "numeric" }) + "</div>" +
            '<div class="k-rate r-' + esc(h.rating) + '">' + esc(h.rating) + "</div>" +
            '<div class="k-dlabel">' + esc(h.label || "") + "</div>" +
            (h.wind_mph ? '<div class="k-dstat">Wind <b>' + esc(h.wind_mph) + "</b> mph</div>" : "") +
            (h.gust_mph ? '<div class="k-dstat">Gusts <b>' + esc(h.gust_mph) + "</b></div>" : "") +
            (h.highs_f ? '<div class="k-dstat">Highs <b>' + esc(h.highs_f) + "°F</b></div>" : "") +
            '<div class="k-acts">' + ACTS.filter(([k]) => ga[k]).map(([k, n]) => '<span class="k-act ' + esc(ga[k]) + '">' + n + "</span>").join("") + "</div></div>";
        }).join("") + "</div>" +
        '<div class="k-wxfoot"><div class="k-band">' + (picks.length ? "<b>Top picks" + (gd.top_picks.activities ? " for " + esc(gd.top_picks.activities) : "") + ":</b> " + esc(picks.join(" · ")) : "<b>No top picks</b> in Gordon's current file") + "</div>" +
        '<div class="k-band"><b>Brian Head skiing:</b> ' + (skiAll ? esc(skiAll) + " all " + days.length + " days" : esc(ski[0] || "n/a") + " today") +
        (bh && bh.snow_depth_in != null && bh.skiing_source === "gordon" ? " · model base ~" + esc(bh.snow_depth_in) + " in today" : "") + "</div></div></div>",
    };
  }

  /* ---------- calendar ---------- */
  function upcomingEvents() {
    const c = data.calendar;
    if (!c || !Array.isArray(c.events)) return [];
    const t = todayISO();
    const horizon = new Date(); horizon.setDate(horizon.getDate() + 21);
    const hz = horizon.toLocaleDateString("en-CA", { timeZone: TZ });
    const seen = new Set();
    return c.events.filter((e) => e && e.title && e.start && (e.end || e.start) >= t && e.start <= hz)
      .filter((e) => !/^cancel/i.test(e.title) && !HELD_BACK.some((r) => r.test(e.title)))
      .filter((e) => { const k = e.title + "|" + e.start; if (seen.has(k)) return false; seen.add(k); return true; })
      .filter((e) => !(e.start < t && pdate(e.end) - pdate(e.start) > 20 * 864e5)) // skip month-long items already underway
      .sort((a, b) => (a.start < t ? t : a.start).localeCompare(b.start < t ? t : b.start) || a.start.localeCompare(b.start));
  }
  function evRow(e) {
    const t = todayISO();
    const now = e.start <= t;
    const d = pdate(now ? t : e.start);
    const span = e.end && e.end !== e.start ? (now ? "Happening now · through " : fmtDay(pdate(e.start), { month: "short", day: "numeric" }) + " – ") + fmtDay(pdate(e.end), { month: "short", day: "numeric" }) : "";
    return '<div class="k-ev' + (now ? " now" : "") + '"><div class="k-evdate"><div class="m">' + fmtDay(d, { month: "short" }) + '</div><div class="d">' + d.getDate() + '</div><div class="w">' + (now ? "Now" : fmtDay(d, { weekday: "short" })) + "</div></div>" +
      '<div><div class="k-evtitle clamp2">' + esc(e.title) + "</div>" + (span ? '<div class="k-evspan">' + esc(span) + "</div>" : "") + "</div></div>";
  }
  function calendarSlides() {
    const ev = upcomingEvents();
    if (!ev.length) return [{ key: "calendar", section: "Calendar", ms: 12000, html: () => empty("Coming Up", "No upcoming events in the next three weeks.") }];
    const per = 14;
    return chunk(ev, per).slice(0, 3).map((p, i, all) => ({
      key: "calendar", section: "Calendar", ms: 20000,
      html: () => head("Coming Up <em>· next 3 weeks</em>", (ev.length > per * all.length ? "Next " + per * all.length + " of " + ev.length + " events" : ev.length + " events on your calendar") + (all.length > 1 ? " · page " + (i + 1) + " of " + all.length : "")) +
        '<div class="k-body k-cal k-stagger">' + p.map(evRow).join("") + "</div>",
    }));
  }

  /* ---------- deals ---------- */
  let dealCycle = 0;
  function dealPicks() {
    const d = data.deals;
    if (!d || !Array.isArray(d.items)) return [];
    const live = d.items.filter((i) => i && i.item && i.deal_status === "live" && typeof i.price === "number" && i.image);
    const byShelf = {};
    live.sort((a, b) => String(b.date_found || "").localeCompare(String(a.date_found || ""))).forEach((i) => { (byShelf[i.shelf] = byShelf[i.shelf] || []).push(i); });
    const order = (d.sections || []).map((s) => s.id).filter((id) => byShelf[id]);
    const titles = {}; (d.sections || []).forEach((s) => { titles[s.id] = s.title; });
    const picks = [];
    for (let k = 0; picks.length < 6 && k < order.length * 3; k++) {
      const shelf = order[(k + dealCycle) % order.length];
      const list = byShelf[shelf];
      const it = list[(dealCycle + Math.floor(k / order.length)) % list.length];
      if (it && picks.indexOf(it) < 0) { it._shelf = titles[shelf]; picks.push(it); }
    }
    return picks;
  }
  function dealsSlide() {
    return {
      key: "deals", section: "Deals", ms: 18000,
      html: () => {
        const picks = dealPicks(); dealCycle++;
        if (!picks.length) return empty("Holiday Deals", "No live deals in the current sweep.");
        const d = data.deals;
        return head("Holiday Deals <em>still live</em>", "From Frank & Sam's sweeps" + (d.updated_at ? " · last swept " + esc(fmtStamp(d.updated_at)) : "") + "<br>Prices as last seen; check before buying") +
          '<div class="k-body k-deals k-stagger">' + picks.map((i) => '<div class="k-card k-deal">' + photoHtml(i.image, i.image_alt || i.item, "", monoOf(i.retailer || i.item)) +
            '<div class="k-info"><div class="k-row"><span class="k-price">' + esc(usd(i.price)) + "</span>" + (i.regular_price != null ? '<span class="k-meta">reg. ' + esc(usd(i.regular_price)) + "</span>" : "") + "</div>" +
            '<div class="k-title clamp2">' + esc(i.item) + "</div>" +
            '<div class="k-meta clamp2">' + esc([i.retailer, i._shelf].filter(Boolean).join(" · ")) + "</div>" +
            (i.discount ? '<div class="k-off">' + esc(i.discount) + "</div>" : "") + "</div></div>").join("") + "</div>";
      },
    };
  }

  /* ---------- bitcoin ---------- */
  function chartSvg(pts) {
    const W = 1080, H = 430, P = 8;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    const X = (x) => P + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * P), Y = (y) => P + (1 - (y - y0) / (y1 - y0 || 1)) * (H - 70);
    const line = pts.map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1)).join(" ");
    const area = line + " L" + X(x1).toFixed(1) + " " + (H - 62) + " L" + X(x0).toFixed(1) + " " + (H - 62) + " Z";
    const days = [];
    for (let i = 0; i <= 6; i++) { const t = x0 + ((x1 - x0) * i) / 6; days.push('<text x="' + X(t).toFixed(0) + '" y="' + (H - 20) + '" fill="#a8998a" font-size="22" text-anchor="' + (i === 0 ? "start" : i === 6 ? "end" : "middle") + '" font-family="Segoe UI,Helvetica,Arial">' + new Date(t).toLocaleDateString("en-US", { timeZone: TZ, weekday: "short" }) + "</text>"); }
    return '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none"><defs><linearGradient id="kbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8891c" stop-opacity=".45"/><stop offset="1" stop-color="#e8891c" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="' + area + '" fill="url(#kbg)"/><path d="' + line + '" fill="none" stroke="#f0a046" stroke-width="4" stroke-linejoin="round"/>' +
      '<text x="' + (W - P) + '" y="' + (Y(y1) + 24) + '" fill="#cdbfa8" font-size="22" text-anchor="end" font-family="Segoe UI,Helvetica,Arial">7-day high ' + usd(y1, 0) + "</text>" +
      '<text x="' + (W - P) + '" y="' + (Y(y0) - 10) + '" fill="#cdbfa8" font-size="22" text-anchor="end" font-family="Segoe UI,Helvetica,Arial">7-day low ' + usd(y0, 0) + "</text>" + days.join("") + "</svg>";
  }
  const big = (v) => (v == null || !isFinite(v) ? "—" : v >= 1e12 ? "$" + (v / 1e12).toFixed(2) + "T" : v >= 1e9 ? "$" + (v / 1e9).toFixed(1) + "B" : usd(v, 0));
  function ago(s) { const m = (Date.now() - new Date(s).getTime()) / 60000; if (!isFinite(m)) return ""; return m < 60 ? Math.max(1, Math.round(m)) + "m ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; }
  function bitcoinSlide() {
    return {
      key: "bitcoin", section: "Bitcoin", ms: 20000, prep: loadBitcoin,
      html: () => {
        const p = btc.price;
        const stats = p ? (p.mcap != null ? "<div>Market cap<b>" + big(p.mcap) + "</b></div>" : "") + (p.vol != null ? "<div>24h volume<b>" + big(p.vol) + "</b></div>" : "") +
          (p.high ? "<div>24h high<b>" + usd(p.high, 0) + "</b></div><div>24h low<b>" + usd(p.low, 0) + "</b></div>" : "") : "";
        const news = btc.news && btc.news.length
          ? '<ul class="k-news k-stagger">' + btc.news.map((n) => '<li><div class="t clamp2">' + esc(n.title) + '</div><div class="s">Bitcoin.com News · ' + esc(ago(n.date)) + "</div></li>").join("") + "</ul>"
          : '<div class="k-empty" style="font-size:30px">Headlines unavailable right now.</div>';
        return head('<span class="k-coin">₿</span>Bitcoin', "Live price · fetched on this screen" + (btc.at ? " at " + esc(new Date(btc.at).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" })) + " PT" : "")) +
          '<div class="k-body k-btc"><div class="k-btcpanel">' +
          (p ? '<div><span class="k-btcprice">' + usd(p.price) + '</span><span class="k-btcchg ' + (p.change == null ? "" : p.change >= 0 ? "up" : "down") + '">' + (p.change == null ? "" : (p.change >= 0 ? "▲ +" : "▼ ") + p.change.toFixed(2) + "% 24h") + "</span></div>" +
            '<div class="k-btcstats">' + stats + "</div>"
            : '<div class="k-btcprice" style="font-size:64px">Price unavailable</div><div class="k-btcsrc">CoinGecko and Coinbase did not respond; will retry.</div>') +
          '<div class="k-btcchart">' + (btc.chart ? chartSvg(btc.chart.pts) : '<div class="k-empty" style="color:#a8998a;font-size:30px">Chart unavailable</div>') + "</div>" +
          '<div class="k-btcsrc">' + esc([p && p.src, btc.chart && btc.chart.src !== (p && p.src) ? btc.chart.src : null].filter(Boolean).join(" · ")) + " · Not financial advice</div></div>" +
          "<div>" + news + "</div></div>";
      },
    };
  }

  /* ---------- overview ---------- */
  function overviewSlide() {
    return {
      key: "overview", section: "At a glance", ms: 16000, prep: loadBitcoin,
      html: () => {
        const n = new Date();
        const hr = Number(n.toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hour12: false }));
        const greet = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
        const days = weatherDays(), t = todayISO();
        const td = days.find((d) => d.date === t);
        const best = days.filter((d) => d.top_pick_rank).sort((a, b) => a.top_pick_rank - b.top_pick_rank)[0];
        const ev = upcomingEvents().slice(0, 9);
        const g = golfTop()[0], v = vehTop()[0];
        const wxTile = '<div class="k-tile"><div class="k-tile-h">Weather · Gordon</div><div class="k-tile-b">' +
          (days.length ? (td ? '<div class="k-ovline">Today: <span class="k-rate r-' + esc(td.headline.rating) + '" style="font-size:24px;padding:4px 12px">' + esc(td.headline.rating) + "</span> " + esc(td.headline.label || "") + "</div>" : "") +
            (best ? '<div class="k-ovline">Best pick: <b>' + fmtDay(pdate(best.date), { weekday: "long", month: "short", day: "numeric" }) + "</b> · " + esc(best.headline.rating) + " · " + esc(best.headline.label || "") + "</div>" : "") +
            (best && best.headline.wind_mph ? '<div class="k-ovline">Wind ' + esc(best.headline.wind_mph) + " mph" + (best.headline.highs_f ? " · highs " + esc(best.headline.highs_f) + "°F" : "") + "</div>" : "")
            : '<div class="k-ovline">No current forecast.</div>') + "</div></div>";
        const calTile = '<div class="k-tile"><div class="k-tile-h">Coming up</div><div class="k-tile-b">' +
          (ev.length ? ev.map((e) => '<div class="k-ovline clamp2"><b>' + (e.start <= t ? "Now" : fmtDay(pdate(e.start), { weekday: "short", month: "short", day: "numeric" })) + "</b> · " + esc(e.title) + "</div>").join("") : '<div class="k-ovline">Nothing in the next three weeks.</div>') + "</div></div>";
        const p = btc.price;
        const btcTile = '<div class="k-tile"><div class="k-tile-h">Bitcoin</div><div class="k-tile-b">' +
          (p ? '<div style="font:700 64px var(--sans);color:var(--black)">' + usd(p.price, 0) + "</div>" + (p.change != null ? '<div class="k-ovline" style="color:' + (p.change >= 0 ? "#3f6a2a" : "var(--red)") + '"><b>' + (p.change >= 0 ? "▲ +" : "▼ ") + p.change.toFixed(2) + "%</b> in 24 hours</div>" : "")
            : '<div class="k-ovline">Price unavailable right now.</div>') + "</div></div>";
        const pick = (l, label, line) => '<div class="k-tile"><div class="k-tile-h">' + label + "</div>" + (l ? photoHtml(firstPhoto(l), l.title, "kb", monoOf(l.title)) + '<div class="k-tile-b"><div class="k-row"><span class="k-price" style="font-size:34px">' + esc(usd(l.price)) + "</span>" + line + '</div><div class="k-title clamp2" style="font-size:26px">' + esc(l.title) + "</div></div>" : '<div class="k-tile-b"><div class="k-ovline">No listings right now.</div></div>') + "</div>";
        const ve = v && v.estimates || {};
        return '<div class="k-ov">' +
          '<div class="k-hello"><div class="big">' + greet + ", <em>Michael</em></div><div class=\"sm\">" + n.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", year: "numeric" }) + "</div></div>" +
          '<div style="display:flex;flex-direction:column;gap:26px" class="k-stagger">' + wxTile + btcTile + "</div>" +
          calTile.replace('class="k-tile"', 'class="k-tile" style="grid-row:2"') +
          '<div style="display:grid;grid-template-rows:1fr 1fr;gap:26px;min-height:0" class="k-stagger">' +
          pick(g, "Top golf pick", g ? '<span class="k-chip g-' + esc(g.grade) + '">' + esc(g.grade) + "</span>" : "") +
          pick(v, "Top vehicle flip", v && (ve.roi_pct != null) ? '<span class="k-chip est">ROI ' + esc(ve.roi_pct) + "% est.</span>" : "") + "</div></div>";
      },
    };
  }


  /* ---------- YouTube: newest uploads from the watched channel list (data/youtube/videos.json; channels edited on the Photos & Channels tab) ---------- */
  function ytAge(s) {
    const m = (Date.now() - new Date(s).getTime()) / 60000;
    if (!isFinite(m)) return "";
    return m < 60 ? "Just posted" : m < 1440 ? Math.round(m / 60) + "h ago" : m < 2880 ? "Yesterday" : Math.round(m / 1440) + " days ago";
  }
  function preloadImgs(urls) {
    return Promise.all(urls.map((u) => new Promise((res) => { const im = new Image(); const t = setTimeout(res, 5000); im.onload = im.onerror = () => { clearTimeout(t); res(); }; im.referrerPolicy = "no-referrer"; im.src = u; })));
  }
  function youtubeSlide() {
    const y = data.youtube;
    const vids = (y && Array.isArray(y.videos) ? y.videos : []).filter((v) => v && v.id && v.thumb).slice(0, 9);
    if (!vids.length) return { key: "youtube", section: "YouTube", ms: 12000, html: () => empty("New on YouTube", "No recent uploads from the channel list.") };
    // "New today" = posted on today's calendar day in Los Angeles (worked out here, so it stays right as the day changes).
    const dayOf = (s) => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleDateString("en-CA", { timeZone: TZ }); };
    const isToday = (s) => !!s && dayOf(s) === todayISO();
    const chs = (y.channels || []).filter((c) => c && c.id);
    const chToday = chs.filter((c) => isToday(c.latest_published)).length;
    return {
      key: "youtube", section: "YouTube · New uploads", ms: 26000, cls: "k-ytslide", prep: () => preloadImgs(vids.map((v) => v.thumb)),
      html: () => head("New on YouTube " + (chs.length ? "<em>· " + (chToday ? chToday + " of " + chs.length + " channels posted today" : "no new uploads today") + "</em>" : "<em>· recent uploads</em>"),
          "Your " + (chs.length || "") + " watched channels<br>List updated " + esc(fmtStamp(y.generated_at))) +
        '<div class="k-body k-yt k-stagger">' + vids.map((v) => {
          const d = new Date(v.published), td = isToday(v.published);
          return '<div class="k-ytc"><img src="' + esc(v.thumb) + '" alt="" referrerpolicy="no-referrer" onerror="this.style.display=\'none\'" />' +
            (td ? '<span class="k-ytnew">New today</span>' : "") +
            '<span class="k-ytage' + (td ? " today" : "") + '">' + esc(ytAge(v.published)) + "</span>" +
            '<div class="k-ytinfo"><div class="k-yttitle clamp2">' + esc(v.title) + '</div><div class="k-ytmeta"><b>' + esc(v.channel) + "</b>" +
            (isNaN(d) ? "" : " · " + esc(d.toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" }))) + "</div></div></div>";
        }).join("") + "</div>",
    };
  }

  /* ---------- general news headlines (public RSS fetched by THIS browser each time the slide opens; no bot, no server) ---------- */
  // National: ABC News US headlines (abcnews.com; the old abcnews.go.com address redirects without CORS headers). World: The New York Times World. Both send "access-control-allow-origin: *" and carry their
  // own thumbnails in the feed (media:thumbnail / media:content), so nothing is looked up separately. Items without a feed image are skipped.
  const NEWS_FEEDS = [
    { id: "us", label: "National", source: "ABC News", url: "https://abcnews.com/abcnews/usheadlines" },
    { id: "world", label: "World", source: "The New York Times", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml" },
  ];
  const NEWS_CACHE_MS = 3 * 60 * 1000; // re-pull when the slide opens if the last pull is older than 3 minutes
  const NEWS_MAX_AGE_MS = 3 * 864e5;
  const news = { at: 0, items: {}, updated: 0, skipped: 0 };
  function feedImage(it) {
    const c = [];
    ["media:thumbnail", "media:content"].forEach((tag) => Array.from(it.getElementsByTagName(tag)).forEach((n) => {
      const u = n.getAttribute("url"), m = n.getAttribute("medium"), ty = n.getAttribute("type") || "";
      if (u && /^https:\/\//.test(u) && (!m || m === "image") && (!ty || /^image\//.test(ty)) && !/\.(mp4|webm|m3u8)(\?|$)/i.test(u)) c.push({ u, w: Number(n.getAttribute("width")) || 0, h: Number(n.getAttribute("height")) || 0 });
    }));
    Array.from(it.getElementsByTagName("enclosure")).forEach((n) => { const u = n.getAttribute("url"); if (u && /^https:\/\//.test(u) && /^image\//.test(n.getAttribute("type") || "")) c.push({ u, w: 0, h: 0 }); });
    if (!c.length) return null;
    const fit = c.filter((x) => x.w >= 600 && x.w <= 1200); // big enough for a TV card, not an original
    const pool = fit.length ? fit : c;
    pool.sort((a, b) => Math.abs((a.w / (a.h || 1)) - 16 / 9) - Math.abs((b.w / (b.h || 1)) - 16 / 9) || b.w - a.w);
    return pool[0].u;
  }
  async function pullNewsFeed(f) {
    const xml = await getText(f.url, 9000);
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("bad feed");
    const out = []; let skipped = 0; const seen = new Set();
    Array.from(doc.getElementsByTagName("item")).forEach((it) => {
      const t = ((it.getElementsByTagName("title")[0] || {}).textContent || "").replace(/\s+/g, " ").trim();
      const link = ((it.getElementsByTagName("link")[0] || {}).textContent || "").trim();
      const when = Date.parse(((it.getElementsByTagName("pubDate")[0] || {}).textContent || "").trim());
      if (!t || !/^https:\/\//.test(link) || !isFinite(when) || Date.now() - when > NEWS_MAX_AGE_MS || seen.has(t)) return;
      if (HELD_BACK.some((r) => r.test(t)) || /casino|gambl|sportsbook|betting|lottery|powerball/i.test(t)) return;
      const img = feedImage(it);
      if (!img) { skipped++; return; }
      seen.add(t); out.push({ title: t, link, when, img, feed: f.id, source: f.source, label: f.label });
    });
    out.sort((a, b) => b.when - a.when);
    // Prefer real headlines over video/live segments ("WATCH:", "LIVE:"); use the segments only if fewer than 6 headlines remain.
    const seg = (x) => /^\s*(watch|live)\s*:/i.test(x.title);
    const real = out.filter((x) => !seg(x));
    return { items: real.length >= 6 ? real : real.concat(out.filter(seg)), skipped };
  }
  async function loadNews() {
    if (Date.now() - news.at < NEWS_CACHE_MS) return;
    news.at = Date.now();
    const res = await Promise.allSettled(NEWS_FEEDS.map(pullNewsFeed));
    let ok = false; news.skipped = 0;
    res.forEach((r, i) => { if (r.status === "fulfilled") { news.items[NEWS_FEEDS[i].id] = r.value.items; news.skipped += r.value.skipped; ok = true; } }); // a failed pull keeps the last good items
    if (ok) news.updated = Date.now();
    else news.at = 0; // nothing loaded: try again next time the slide opens
    const all = [].concat((news.items.us || []).slice(0, 9), (news.items.world || []).slice(0, 9));
    await preloadImgs(all.map((x) => x.img));
  }
  function newsAge(ms) {
    const m = (Date.now() - ms) / 60000;
    return m < 2 ? "Just now" : m < 60 ? Math.round(m) + " min ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago";
  }
  function newsSlide() {
    return {
      key: "news", section: "News · Headlines", ms: 26000, cls: "k-ytslide k-newsslide", prep: loadNews,
      html: () => {
        const us = (news.items.us || []).slice(), wd = (news.items.world || []).slice();
        // 3 x 3 grid, 9 stories: 5 National then 4 World; if one feed is short, the other fills up to 9.
        let n = Math.min(5, us.length), w = Math.min(4, wd.length);
        if (n < 5 && wd.length > w) w = Math.min(wd.length, 9 - n);
        if (w < 4 && us.length > n) n = Math.min(us.length, 9 - w);
        const cells = us.slice(0, n).concat(wd.slice(0, w));
        if (!cells.length) return empty("Headlines", "Couldn't reach the news feeds just now. They are tried again each time this slide opens.");
        const srcs = NEWS_FEEDS.filter((f) => (news.items[f.id] || []).length).map((f) => f.source);
        return head("Headlines <em>· national &amp; world</em>", esc(srcs.join(" · ")) + "<br>Pulled " + esc(new Date(news.updated).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" })) + " PT as this slide opened") +
          '<div class="k-body k-yt k-stagger">' + cells.map((x) =>
            '<div class="k-ytc k-newsc"><img src="' + esc(x.img) + '" alt="" referrerpolicy="no-referrer" onerror="this.style.display=\'none\'" />' +
            '<span class="k-yttopic ' + (x.feed === "us" ? "t5" : "t4") + '">' + esc(x.label) + "</span>" +
            '<span class="k-ytage">' + esc(newsAge(x.when)) + "</span>" +
            '<div class="k-ytinfo"><div class="k-yttitle clamp3">' + esc(x.title) + '</div><div class="k-ytmeta">' + esc(x.source) + "</div></div></div>").join("") + "</div>";
      },
    };
  }

  /* ---------- personal photos (data/photos/manifest.json, managed from the dashboard Photos tab) ---------- */
  const PHOTO_MS = 14000;
  const PHOTO_HALF_MS = Math.round(PHOTO_MS / 2);
  const PHOTO_OFFSET_KEY = "martin-kiosk-photo-offset";
  const PHOTO_FX_KEY = "martin-kiosk-photo-fx";
  // Mid-slide morph effects (A -> B at the halfway point). Reduced motion always uses the gentle crossfade.
  const PHOTO_FX = ["crosszoom", "flip", "blurdissolve", "slideh", "slidev", "iris", "diagonal"];
  const PHOTO_FX_MS = 1600;
  let photoMidTimer = null, photoFxCleanup = null, lastPhotoFx = null;
  function enabledPhotos() {
    const m = data.photos;
    if (!m || !Array.isArray(m.photos)) return [];
    return m.photos.filter((p) => p && p.file && p.enabled !== false);
  }
  const photoUrl = (p) => "data/photos/" + p.file;
  function preloadPhoto(p) {
    return new Promise((res) => {
      const im = new Image();
      const t = setTimeout(res, 6000);
      const done = () => { clearTimeout(t); res(); };
      im.onload = () => { if (im.decode) im.decode().then(done, done); else done(); };
      im.onerror = done;
      im.src = photoUrl(p);
    });
  }
  function photoLayer(p, which) {
    // Contain-fit (never crop faces): scale to the room, centred on a blurred copy of the same photo.
    const room = $("k-room");
    const aw = 1920 - 120, ah = (room && room.clientHeight || 880) - 64;
    const sc = Math.min(aw / (p.w || 1600), ah / (p.h || 1200));
    const w = Math.round((p.w || 1600) * sc), h = Math.round((p.h || 1200) * sc);
    const u = esc(photoUrl(p));
    return '<div class="k-player k-player-' + which + '"><div class="k-pbg" style="background-image:url(&quot;' + u + '&quot;)"></div><div class="k-pshade"></div>' +
      '<div class="k-pframe" style="width:' + w + "px;height:" + h + 'px"><img src="' + u + '" alt="' + esc(p.alt || p.caption || "Photo") + '" width="' + w + '" height="' + h + '" />' +
      (p.caption ? '<div class="k-pcap">' + esc(p.caption) + "</div>" : "") + "</div></div>";
  }
  function reducedMotion() {
    try { return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
  }
  function pickPhotoFx() {
    if (reducedMotion()) return "crossfade";
    let prev = lastPhotoFx;
    if (!prev) { try { prev = localStorage.getItem(PHOTO_FX_KEY); } catch (e) {} }
    const pool = PHOTO_FX.filter((f) => f !== prev);
    const fx = pool[Math.floor(Math.random() * pool.length)];
    lastPhotoFx = fx;
    try { localStorage.setItem(PHOTO_FX_KEY, fx); } catch (e) {}
    return fx;
  }
  function clearPhotoMid() {
    if (photoMidTimer) { clearTimeout(photoMidTimer); photoMidTimer = null; }
    if (photoFxCleanup) { clearTimeout(photoFxCleanup); photoFxCleanup = null; }
  }
  // Swap layer A for layer B inside this slide element with one randomly chosen effect.
  function runPhotoMorph(el) {
    const stage = el && el.querySelector(".k-pstage");
    if (!stage || !stage.querySelector(".k-player-b")) return;
    const fx = pickPhotoFx();
    stage.setAttribute("data-fx", fx);
    stage.classList.add("k-pmorph");
    void stage.offsetWidth;
    stage.classList.add("k-pmorph-run");
    photoFxCleanup = setTimeout(() => {
      photoFxCleanup = null;
      if (!stage.isConnected) return;
      stage.classList.remove("k-pmorph", "k-pmorph-run");
      stage.classList.add("k-pdone");
    }, PHOTO_FX_MS + 150);
  }
  function photoSlide(pair) {
    const a = pair[0], b = pair.length > 1 ? pair[1] : null;
    return {
      key: "photo", section: "Photos", ms: PHOTO_MS, cls: "k-photoslide",
      prep: () => Promise.all([preloadPhoto(a)].concat(b ? [preloadPhoto(b)] : [])),
      html: () => '<div class="k-pstage' + (b ? " k-phasb" : "") + '">' + photoLayer(a, "a") + (b ? photoLayer(b, "b") : "") + "</div>",
      afterShow: b ? (el) => {
        const started = Date.now();
        photoMidTimer = setTimeout(() => { photoMidTimer = null; runPhotoMorph(el); }, Math.max(0, PHOTO_HALF_MS - (Date.now() - started)));
      } : null,
    };
  }
  // Photo slides for this pass. Each slide pairs two distinct photos (A, then B after the midpoint), so a pass can
  // show up to 2 photos per content slide. Capped at one photo slide between content slides; the window rotates
  // each pass (offset kept in localStorage so reloads continue where they left off).
  function photoSlides(maxN) {
    const all = enabledPhotos();
    const n = all.length;
    if (!n) return [];
    if (n === 1) return [photoSlide([all[0]])];
    const slots = Math.min(maxN, Math.ceil(n / 2));
    let off = 0;
    try { off = Number(localStorage.getItem(PHOTO_OFFSET_KEY)) || 0; } catch (e) {}
    off = ((off % n) + n) % n;
    const pairs = [];
    for (let i = 0; i < slots; i++) {
      const a = all[(off + 2 * i) % n], b = all[(off + 2 * i + 1) % n];
      pairs.push(photoSlide(a === b ? [a] : [a, b]));
    }
    const shown = slots * 2;
    if (n > shown || n % 2 === 1) {
      try { localStorage.setItem(PHOTO_OFFSET_KEY, String((off + shown) % n)); } catch (e) {}
    }
    return pairs;
  }
  // Spread photos evenly between the content slides (never a block); none enabled -> unchanged rotation.
  function mixPhotos(content) {
    const ph = photoSlides(content.length);
    if (!ph.length) return content;
    const out = [], m = content.length;
    let pi = 0;
    for (let i = 0; i < m; i++) {
      out.push(content[i]);
      while (pi < Math.floor(((i + 1) * ph.length) / m)) out.push(ph[pi++]);
    }
    return out;
  }

  /* ---------- rotation ---------- */
  let slides = [], idx = -1, trans = 0, timer = null, cur = null;
  function buildSlides() {
    slides = mixPhotos([overviewSlide()].concat(weatherSlide(), golfSlides(), /* guitarSlides() removed 2026-12-13 */ calendarSlides(), vehicleSlides(), bitcoinSlide(), youtubeSlide(), newsSlide(), dealsSlide()));
    if (HOLD) { const f = slides.filter((s) => s.key === HOLD); if (f.length) slides = f; }
    $("k-dots").innerHTML = slides.map(() => "<span></span>").join("");
    const stamps = [data.golf && data.golf.updated_at, data.vehicles && data.vehicles.updated_at, data.weather && data.weather.updated_at, data.calendar && data.calendar.generated_at].filter(Boolean).map((s) => new Date(s)).filter((d) => !isNaN(d));
    const newest = stamps.length ? new Date(Math.max.apply(null, stamps)) : null;
    $("k-upd").textContent = newest ? "Data updated " + fmtStamp(newest.toISOString()) : "";
  }
  async function next() {
    clearTimeout(timer);
    clearPhotoMid();
    let i = idx + 1;
    if (i >= slides.length || idx < 0) {
      if (Date.now() - loadedAt > DATA_REFRESH_MS || !loadedAt) { try { await loadData(); } catch (e) {} }
      buildSlides();
      i = 0;
    }
    if (HOLD && params.get("n")) i = Math.min(slides.length - 1, Number(params.get("n")) || 0);
    idx = i;
    const s = slides[idx];
    if (s.prep) { try { await s.prep(); } catch (e) {} }
    let html;
    try { html = s.html(); } catch (e) { console.error(e); html = empty(s.section, "This section couldn't be shown right now."); }
    const el = document.createElement("section");
    const tr = TRANSITIONS[trans++ % TRANSITIONS.length];
    el.className = "k-slide k-in-" + tr + (s.cls ? " " + s.cls : "");
    el.innerHTML = html;
    const host = $("k-slides");
    if (cur) { const old = cur; old.classList.add("k-out"); setTimeout(() => old.remove(), 950); }
    host.appendChild(el);
    cur = el;
    if (s.afterShow) { try { s.afterShow(el); } catch (e) { console.error(e); } }
    $("k-section").textContent = s.section;
    Array.from($("k-dots").children).forEach((d, j) => d.classList.toggle("on", j === idx));
    const bar = $("k-progress");
    bar.style.transition = "none"; bar.style.width = "0";
    void bar.offsetWidth;
    if (!HOLD) { bar.style.transition = "width " + s.ms + "ms linear"; bar.style.width = "100%"; }
    if (!HOLD || slides.length > 1) timer = setTimeout(next, HOLD ? s.ms : s.ms);
  }

  async function wake() { try { if (navigator.wakeLock) await navigator.wakeLock.request("screen"); } catch (e) {} }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") wake(); });

  fit(); tick(); setInterval(tick, 10000); wake();
  setTimeout(() => location.reload(), PAGE_RELOAD_MS);
  next();
})();
