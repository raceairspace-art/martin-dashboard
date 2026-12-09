/* Bitcoin: #/bitcoin live view. Everything is fetched in the browser each time the tab is opened.
   Price + chart: CoinGecko public API (no key); fallback Coinbase Exchange public API.
   News: Bitcoin.com News RSS (CORS *) + Hacker News (Algolia) stories mentioning Bitcoin.
   Nothing is estimated or invented: failed sources show an "unavailable" state. */
(function (global) {
  const TZ = "America/Los_Angeles";
  const ORANGE = "#f7931a";
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const RANGES = [
    { key: "1", label: "24H", cbGran: 900, cbCount: 96, fmt: { hour: "numeric", minute: "2-digit" } },
    { key: "7", label: "7D", cbGran: 3600, cbCount: 168, fmt: { weekday: "short", hour: "numeric" } },
    { key: "30", label: "30D", cbGran: 21600, cbCount: 120, fmt: { month: "short", day: "numeric" } },
    { key: "365", label: "1Y", cbGran: 86400, cbCount: 300, fmt: { month: "short", year: "2-digit" } },
  ];
  const state = { range: "1", gen: 0, charts: {}, price: null, built: false };

  const usd = (v, d) => (v == null || !isFinite(v) ? "—" : "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }));
  const big = (v) => {
    if (v == null || !isFinite(v)) return "—";
    if (v >= 1e12) return "$" + (v / 1e12).toFixed(2) + "T";
    if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M";
    return usd(v, 0);
  };
  const pct = (v) => (v == null || !isFinite(v) ? "—" : (v >= 0 ? "+" : "") + v.toFixed(2) + "%");
  const ptTime = (d) => new Date(d).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT";
  function ago(d) {
    const s = (Date.now() - new Date(d).getTime()) / 1000;
    if (!isFinite(s)) return "";
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + "m ago";
    if (s < 86400) return Math.round(s / 3600) + "h ago";
    return Math.round(s / 86400) + "d ago";
  }

  async function getJson(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 12000);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  async function getText(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 12000);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.text();
    } finally { clearTimeout(t); }
  }

  /* ---------- data ---------- */
  async function fetchPrice() {
    try {
      const j = await getJson("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true&include_last_updated_at=true");
      const b = j && j.bitcoin;
      if (!b || !isFinite(b.usd)) throw new Error("no price");
      return { source: "CoinGecko", price: b.usd, change: b.usd_24h_change, mcap: b.usd_market_cap, vol: b.usd_24h_vol, asOf: b.last_updated_at ? b.last_updated_at * 1000 : null };
    } catch (e) {
      const s = await getJson("https://api.exchange.coinbase.com/products/BTC-USD/stats");
      const last = Number(s.last), open = Number(s.open);
      if (!isFinite(last)) throw new Error("no price");
      return { source: "Coinbase Exchange (CoinGecko unavailable)", price: last, change: isFinite(open) && open ? ((last - open) / open) * 100 : null, high: Number(s.high), low: Number(s.low), volBtc: Number(s.volume), asOf: null };
    }
  }
  async function fetchChart(range) {
    const r = RANGES.find((x) => x.key === range);
    try {
      const j = await getJson("https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=" + range);
      const pts = (j.prices || []).filter((p) => Array.isArray(p) && isFinite(p[1]));
      if (pts.length < 2) throw new Error("no points");
      return { source: "CoinGecko", points: pts };
    } catch (e) {
      const end = Math.floor(Date.now() / 1000);
      const start = end - r.cbGran * r.cbCount;
      const c = await getJson("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=" + r.cbGran + "&start=" + new Date(start * 1000).toISOString() + "&end=" + new Date(end * 1000).toISOString());
      const pts = (c || []).map((k) => [k[0] * 1000, k[4]]).sort((a, b) => a[0] - b[0]);
      if (pts.length < 2) throw new Error("no points");
      return { source: "Coinbase Exchange (CoinGecko unavailable)", points: pts };
    }
  }
  async function fetchBitcoinCom() {
    const xml = await getText("https://news.bitcoin.com/feed/");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return Array.from(doc.querySelectorAll("item")).map((it) => ({
      title: (it.querySelector("title") || {}).textContent || "",
      link: (it.querySelector("link") || {}).textContent || "",
      date: (it.querySelector("pubDate") || {}).textContent || "",
      source: "Bitcoin.com News",
      tags: Array.from(it.querySelectorAll("category")).map((c) => c.textContent).slice(0, 2),
    })).filter((x) => x.title && /^https?:\/\//.test(x.link));
  }
  async function fetchHN() {
    const since = Math.floor(Date.now() / 1000) - 14 * 86400;
    const j = await getJson("https://hn.algolia.com/api/v1/search_by_date?query=bitcoin&tags=story&hitsPerPage=50&numericFilters=created_at_i>" + since);
    return (j.hits || [])
      .filter((h) => h.title && /bitcoin|\bbtc\b|satoshi|lightning network/i.test(h.title))
      .map((h) => {
        let host = "";
        try { host = h.url ? new URL(h.url).hostname.replace(/^www\./, "") : "news.ycombinator.com"; } catch (e) {}
        return { title: h.title, link: h.url || "https://news.ycombinator.com/item?id=" + h.objectID, date: h.created_at, source: host, discuss: "https://news.ycombinator.com/item?id=" + h.objectID, points: h.points, comments: h.num_comments };
      })
      .slice(0, 8);
  }

  /* ---------- rendering ---------- */
  const MARK = '<svg class="btc-mark" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="31" fill="' + ORANGE + '"/><text x="32" y="45" text-anchor="middle" font-size="38" font-weight="800" fill="#fff" transform="rotate(14 32 32)" font-family="Arial, Helvetica, sans-serif">&#x20BF;</text></svg>';

  function shell() {
    return '<div class="btc-hero">' +
      '<div class="btc-hero-id">' + MARK + '<div><div class="btc-hero-name">Bitcoin <span>BTC / USD</span></div><div class="btc-hero-price" id="btc-price">Loading…</div><div class="btc-hero-change" id="btc-change"></div></div></div>' +
      '<div class="btc-stats" id="btc-stats"></div>' +
      '</div>' +
      '<div class="btc-card"><div class="btc-card-head"><h3>Price chart</h3><div class="btc-ranges" role="tablist">' +
      RANGES.map((r) => '<button type="button" data-range="' + r.key + '">' + r.label + '</button>').join("") +
      '</div></div><div class="btc-range-stats" id="btc-range-stats"></div><div class="btc-chart" id="btc-chart"><p class="btc-muted">Loading chart…</p></div><div class="btc-src" id="btc-chart-src"></div></div>' +
      '<div class="btc-news-grid"><div class="btc-card"><div class="btc-card-head"><h3>Latest Bitcoin news</h3><span class="btc-muted">Bitcoin.com News</span></div><ul class="btc-news" id="btc-news-main"><li class="btc-muted">Loading news…</li></ul></div>' +
      '<div class="btc-card"><div class="btc-card-head"><h3>Tech &amp; builder chatter</h3><span class="btc-muted">Hacker News, last 14 days</span></div><ul class="btc-news" id="btc-news-hn"><li class="btc-muted">Loading…</li></ul></div></div>' +
      '<div class="btc-foot"><span id="btc-fetched">—</span><button type="button" class="btc-refresh" id="btc-refresh">↻ Refresh now</button></div>';
  }

  function renderPrice(p) {
    const el = document.getElementById("btc-price");
    const ch = document.getElementById("btc-change");
    const st = document.getElementById("btc-stats");
    if (!el) return;
    if (!p) {
      el.textContent = "Price unavailable";
      ch.textContent = "Live price sources (CoinGecko, Coinbase) did not respond. Try Refresh in a minute.";
      ch.className = "btc-hero-change";
      st.innerHTML = "";
      return;
    }
    el.textContent = usd(p.price);
    ch.textContent = p.change == null ? "24h change unavailable" : pct(p.change) + " (24h)";
    ch.className = "btc-hero-change " + (p.change == null ? "" : p.change >= 0 ? "up" : "down");
    const rows = [];
    if (p.mcap != null) rows.push(["Market cap", big(p.mcap)]);
    if (p.vol != null) rows.push(["24h volume", big(p.vol)]);
    if (p.high != null && isFinite(p.high)) rows.push(["24h high", usd(p.high, 0)]);
    if (p.low != null && isFinite(p.low)) rows.push(["24h low", usd(p.low, 0)]);
    if (p.volBtc != null && isFinite(p.volBtc)) rows.push(["24h volume", Math.round(p.volBtc).toLocaleString() + " BTC"]);
    rows.push(["Price source", p.source + (p.asOf ? " · as of " + ptTime(p.asOf) : "")]);
    st.innerHTML = rows.map((r) => '<div class="btc-stat' + (r[0] === "Price source" ? " wide" : "") + '"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>').join("");
  }

  function renderChart(range) {
    const box = document.getElementById("btc-chart");
    const src = document.getElementById("btc-chart-src");
    const rs = document.getElementById("btc-range-stats");
    if (!box) return;
    document.querySelectorAll(".btc-ranges button").forEach((b) => b.classList.toggle("active", b.getAttribute("data-range") === range));
    const c = state.charts[range];
    if (!c) { box.innerHTML = '<p class="btc-muted">Loading chart…</p>'; rs.innerHTML = ""; src.textContent = ""; return; }
    if (c.error) {
      box.innerHTML = '<p class="btc-error">Chart data unavailable right now (' + esc(c.error) + '). CoinGecko\'s free API is rate limited; try Refresh in a minute.</p>';
      rs.innerHTML = ""; src.textContent = ""; return;
    }
    const pts = c.points;
    const R = RANGES.find((x) => x.key === range);
    const W = Math.max(320, box.clientWidth || 800), H = W < 560 ? 230 : 300;
    const padL = 8, padR = 64, padT = 14, padB = 26;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = xs[0], x1 = xs[xs.length - 1];
    let lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    const pad = (hi - lo) * 0.08 || hi * 0.01; const ylo = lo - pad, yhi = hi + pad;
    const X = (t) => padL + ((t - x0) / (x1 - x0 || 1)) * (W - padL - padR);
    const Y = (v) => padT + (1 - (v - ylo) / (yhi - ylo || 1)) * (H - padT - padB);
    const line = pts.map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1)).join(" ");
    const area = line + " L" + X(x1).toFixed(1) + " " + (H - padB) + " L" + X(x0).toFixed(1) + " " + (H - padB) + " Z";
    const up = ys[ys.length - 1] >= ys[0];
    const col = up ? ORANGE : "#ff5d5d";
    let grid = "";
    for (let i = 0; i <= 4; i++) {
      const v = ylo + ((yhi - ylo) * i) / 4, y = Y(v);
      grid += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" class="btc-grid"/><text x="' + (W - padR + 6) + '" y="' + (y + 4).toFixed(1) + '" class="btc-axis">' + usd(v, 0) + '</text>';
    }
    for (let i = 0; i <= 4; i++) {
      const t = x0 + ((x1 - x0) * i) / 4, x = X(t);
      const lab = new Date(t).toLocaleString("en-US", Object.assign({ timeZone: TZ }, R.fmt));
      grid += '<text x="' + x.toFixed(1) + '" y="' + (H - 6) + '" class="btc-axis" text-anchor="' + (i === 0 ? "start" : i === 4 ? "end" : "middle") + '">' + esc(lab) + '</text>';
    }
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Bitcoin price chart, ' + R.label + '">' +
      '<defs><linearGradient id="btcfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="' + col + '" stop-opacity="0.45"/><stop offset="100%" stop-color="' + col + '" stop-opacity="0"/></linearGradient>' +
      '<filter id="btcglow"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' +
      grid + '<path d="' + area + '" fill="url(#btcfill)"/><path d="' + line + '" fill="none" stroke="' + col + '" stroke-width="2.2" filter="url(#btcglow)"/>' +
      '<line id="btc-xh" class="btc-xh" y1="' + padT + '" y2="' + (H - padB) + '" x1="-10" x2="-10"/><circle id="btc-dot" r="4.5" cx="-10" cy="-10" fill="' + col + '" stroke="#0b0d12" stroke-width="2"/>' +
      '<rect x="' + padL + '" y="0" width="' + (W - padL - padR) + '" height="' + H + '" fill="transparent" id="btc-hit"/></svg><div class="btc-tip hidden" id="btc-tip"></div>';
    const first = ys[0], last = ys[ys.length - 1];
    const chg = ((last - first) / first) * 100;
    rs.innerHTML = '<span>' + R.label + ' change <b class="' + (chg >= 0 ? "up" : "down") + '">' + pct(chg) + '</b></span><span>High <b>' + usd(hi, 0) + '</b></span><span>Low <b>' + usd(lo, 0) + '</b></span><span>' + pts.length + ' data points</span>';
    src.textContent = "Source: " + c.source + " · fetched " + ptTime(c.fetchedAt);
    const hit = document.getElementById("btc-hit"), tip = document.getElementById("btc-tip"), xh = document.getElementById("btc-xh"), dot = document.getElementById("btc-dot");
    const move = (ev) => {
      const rect = hit.ownerSVGElement.getBoundingClientRect();
      const cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      const t = x0 + ((cx - padL) / (W - padL - padR)) * (x1 - x0);
      let bi = 0, bd = Infinity;
      for (let i = 0; i < pts.length; i++) { const d = Math.abs(pts[i][0] - t); if (d < bd) { bd = d; bi = i; } }
      const p = pts[bi], px = X(p[0]), py = Y(p[1]);
      xh.setAttribute("x1", px); xh.setAttribute("x2", px); dot.setAttribute("cx", px); dot.setAttribute("cy", py);
      tip.classList.remove("hidden");
      tip.innerHTML = "<b>" + usd(p[1]) + "</b><span>" + esc(ptTime(p[0])) + "</span>";
      tip.style.left = Math.min(Math.max(px - 70, 0), W - 150) + "px";
      tip.style.top = Math.max(py - 58, 0) + "px";
    };
    hit.addEventListener("mousemove", move);
    hit.addEventListener("touchmove", move, { passive: true });
    hit.addEventListener("mouseleave", () => { tip.classList.add("hidden"); xh.setAttribute("x1", -10); xh.setAttribute("x2", -10); dot.setAttribute("cx", -10); });
  }

  function renderNews(id, items, err, emptyMsg) {
    const ul = document.getElementById(id);
    if (!ul) return;
    if (err) { ul.innerHTML = '<li class="btc-error">News feed unavailable right now (' + esc(err) + ').</li>'; return; }
    if (!items.length) { ul.innerHTML = '<li class="btc-muted">' + esc(emptyMsg) + '</li>'; return; }
    ul.innerHTML = items.map((n) => {
      const meta = [esc(n.source), n.date ? esc(ptTime(n.date)) + " · " + esc(ago(n.date)) : ""].filter(Boolean).join(" · ");
      const extra = n.discuss ? ' · <a href="' + esc(n.discuss) + '" target="_blank" rel="noopener">' + (n.points || 0) + ' pts, ' + (n.comments || 0) + ' comments</a>' : "";
      const tags = n.tags && n.tags.length ? '<span class="btc-tags">' + n.tags.map((t) => '<i>' + esc(t) + '</i>').join("") + '</span>' : "";
      return '<li><a class="btc-headline" href="' + esc(n.link) + '" target="_blank" rel="noopener">' + esc(n.title) + '</a><div class="btc-meta">' + meta + extra + '</div>' + tags + '</li>';
    }).join("");
  }

  async function loadChart(range, gen) {
    try {
      const c = await fetchChart(range);
      c.fetchedAt = Date.now();
      if (gen !== state.gen) return;
      state.charts[range] = c;
    } catch (e) {
      if (gen !== state.gen) return;
      state.charts[range] = { error: e.message || "fetch failed" };
    }
    if (state.range === range) renderChart(range);
  }

  async function refresh() {
    const gen = ++state.gen;
    state.charts = {};
    renderChart(state.range);
    const fetched = document.getElementById("btc-fetched");
    if (fetched) fetched.textContent = "Fetching live data…";
    const pP = fetchPrice().then((p) => { if (gen === state.gen) renderPrice(p); }, () => { if (gen === state.gen) renderPrice(null); });
    const pC = loadChart(state.range, gen);
    const pN = fetchBitcoinCom().then((n) => { if (gen === state.gen) renderNews("btc-news-main", n.slice(0, 10), null, "No stories in the feed right now."); }, (e) => { if (gen === state.gen) renderNews("btc-news-main", [], e.message || "fetch failed"); });
    const pH = fetchHN().then((n) => { if (gen === state.gen) renderNews("btc-news-hn", n, null, "No Bitcoin stories on Hacker News in the last 14 days."); }, (e) => { if (gen === state.gen) renderNews("btc-news-hn", [], e.message || "fetch failed"); });
    await Promise.allSettled([pP, pC, pN, pH]);
    if (gen === state.gen && fetched) fetched.textContent = "Live data fetched " + ptTime(Date.now()) + " · refreshes every time you open this tab";
  }

  function render(container) {
    if (!container) return;
    if (!container.querySelector(".btc-hero")) {
      container.innerHTML = shell();
      container.addEventListener("click", (ev) => {
        const b = ev.target.closest("[data-range]");
        if (b) {
          state.range = b.getAttribute("data-range");
          renderChart(state.range);
          if (!state.charts[state.range]) loadChart(state.range, state.gen);
          return;
        }
        if (ev.target.closest("#btc-refresh")) refresh();
      });
      let rt;
      global.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (location.hash.indexOf("#/bitcoin") === 0) renderChart(state.range); }, 200); });
    }
    refresh();
  }

  global.BitcoinModule = { render, refresh };
})(window);
