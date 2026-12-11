/* Marketplace — Golf companion gear (MarketPlaceMaggie): drivers, woods/hybrids, putters and bags.
   Reads data/marketplace/golf-companions.json (made by scripts/ingest_golf_companions.py). This is the
   active golf hunt since 2026-12-08; the finished iron-set hunt is shown only as collapsed history.
   Every price, grade, rank, category and flag is shown exactly as Maggie's files give it. */
(function (global) {
  const GRADES = ["EXCEPTIONAL", "STRONG", "FAIR", "WEAK", "AVOID"];
  const GRADE_CHIP = { EXCEPTIONAL: "exceptional", STRONG: "strong", FAIR: "fair", WEAK: "weak", AVOID: "weak golf-avoid" };
  /* Target-model run (2026-12-10): display_category splits woods/hybrids into 3-wood / 5-wood. */
  const CATS = ["putter", "driver", "3-wood", "5-wood", "bag"];
  const SINGLE = new Set(["driver", "woods/hybrids", "putter", "bag", "3-wood", "5-wood"]);
  const catOf = (c) => c.display_category || c.category || "";
  const esc = (s) => MartinData.escapeHtml(s);

  /* Brand narrowing (2026-12-09): only listings with show_on_golf_cards true appear on any Golf Gear
     surface. The ingest already publishes hidden ones separately (hidden_listings); this is a second guard. */
  const visible = (c) => c && c.show_on_golf_cards !== false && c.bucket !== "hidden";
  const shownListings = (g) => (g.listings || []).filter(visible);

  function isUnknown(s) { return s == null || s === "" || /^unknown\b/i.test(String(s).trim()); }
  /* Unknown shipping is shown as "Shipping unknown" (never free, never a guessed cost); known shipping as Maggie wrote it. */
  function shipText(s) {
    if (isUnknown(s)) return "Shipping unknown";
    const t = String(s).trim();
    return /^unknown\b/i.test(t) ? "Shipping unknown" + t.slice(7) : "Shipping: " + t;
  }
  /* Numbers get $ formatting; strings (e.g. "$150 (was $170)") are shown exactly as given. */
  function price(p) {
    if (p == null || p === "") return "Price not stated";
    if (typeof p === "number") return "$" + p.toLocaleString("en-US", { minimumFractionDigits: p % 1 ? 2 : 0, maximumFractionDigits: 2 });
    return esc(String(p));
  }
  function siteLabel(c) {
    const src = String(c.source || "").toLowerCase().replace(/\s+/g, "");
    const id = String(c.id || "");
    if (src.startsWith("facebook") || id.startsWith("fb-")) return "Facebook Marketplace";
    if (src.startsWith("offerup") || id.startsWith("ou-")) return "OfferUp";
    if (src.startsWith("2ndswing") || id.startsWith("2s-")) return "2nd Swing";
    if (src.startsWith("playitagain") || id.startsWith("pias-")) return "Play It Again Sports";
    if (src.startsWith("globalgolf") || id.startsWith("gg-")) return "Global Golf";
    if (src.startsWith("craigslist") || id.startsWith("cl-")) return "Craigslist";
    if (src.startsWith("ebay") || id.startsWith("ebay-")) return "eBay";
    if (src.startsWith("golfdepotusa") || id.startsWith("gdusa-")) return "Golf Depot USA";
    return c.source || "";
  }
  function mono(c) {
    const w = String(c.title || "").split(/[\s/]+/).filter((x) => /^[A-Za-z]/.test(x));
    return ((w[0] || "G")[0] + (w[1] || "G")[0]).toUpperCase();
  }
  /* Same photo treatment as golf.js: photos[0], then image_url/image; else the monogram placeholder. */
  function photo(c) {
    if (Array.isArray(c.photos) && c.photos[0]) return c.photos[0];
    return c.image_url || c.image || null;
  }
  function thumb(c) {
    const src = photo(c);
    return src
      ? `<div class="golf-thumb has-photo"><img src="${esc(src)}" alt="${esc(c.title || "")}" loading="lazy" referrerpolicy="no-referrer" /></div>`
      : `<div class="golf-thumb placeholder" aria-hidden="true"><span>${esc(mono(c))}</span></div>`;
  }
  function notSeenBadge(c) {
    const flags = (c.flags || []).map(String);
    const two = flags.find((f) => /2 consecutive|availability doubtful/i.test(f));
    const today = flags.find((f) => /not seen in \d{4}-\d{2}-\d{2}/i.test(f) && !/consecutive/i.test(f));
    if (two) return `<span class="badge golf-unseen-2" title="${esc(two)}">Not seen 2 days</span>`;
    if (today) return `<span class="badge golf-unseen" title="${esc(today)}">Not seen today</span>`;
    return "";
  }

  function card(c, opts) {
    opts = opts || {};
    const top = opts.top && c.top_rank;
    const sold = /^(sold|removed|sold_or_removed)$/i.test(String(c.status || ""));
    const status = sold ? "Sold / no longer available" : (c.status && c.status !== "active" ? c.status : "");
    const ship = typeof c.shipping === "number" ? (c.shipping > 0 ? "Shipping: $" + c.shipping : "Shipping: $0 listed") : shipText(c.shipping);
    const dist = c.distance_mi != null ? ` · ${c.distance_mi} mi` : "";
    const hand = isUnknown(c.hand) ? "not stated" : c.hand;
    const shaft = [isUnknown(c.shaft) ? null : c.shaft, isUnknown(c.flex) ? null : `${c.flex} flex`].filter(Boolean).join(" · ");
    const noun = SINGLE.has(String(c.category || "")) ? "listing" : "set";
    const groups = [];
    (c.linked_listings || []).forEach((l) => {
      const key = [siteLabel(l), l.price, l.location, !!l.unconfirmed].join("|");
      const g = groups.find((x) => x.key === key);
      if (g) g.n += 1; else groups.push({ key, l, n: 1 });
    });
    const linked = groups.map(({ l, n }) => {
      const where = siteLabel(l) || "another site";
      const a = l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(where)} ↗</a>` : esc(where);
      const bits = [l.price != null ? price(l.price) : null, l.location ? esc(l.location) : null].filter(Boolean).join(" · ");
      const verb = where === siteLabel(c) ? `reposted on` : "also posted on";
      const times = n > 1 ? ` ${n} times` : "";
      return l.unconfirmed
        ? `<p class="golf-linked golf-linked-maybe">🔗 Possibly the same ${noun}, ${verb} ${a}${times}${bits ? ` (${bits})` : ""}. Maggie has not confirmed the match. Shown once.</p>`
        : `<p class="golf-linked">🔗 Same ${noun} ${verb} ${a}${times}${bits ? ` (${bits})` : ""} — shown once.</p>`;
    }).join("");
    const flags = (c.flags || []).map((f) => `<span class="golf-flag">${esc(f)}</span>`).join("");
    const link = c.url
      ? `<a class="golf-link" href="${esc(c.url)}" target="_blank" rel="noopener">View on ${esc(siteLabel(c) || "site")} ↗</a>${c.link_verified === false ? ' <span class="badge flag-muted">link unverified</span>' : ""}`
      : `<span class="muted">No link</span>`;
    const newBadge = global.MartinNewBadge ? MartinNewBadge.badgeHtml(c, !!opts.inTop10) : "";
    const seen = [c.first_seen ? `First seen ${esc(MartinData.formatDate(c.first_seen))}` : null,
      c.posted ? `posted ${esc(String(c.posted).slice(0, 10))}` : null].filter(Boolean).join(" · ");
    return `
      <article class="golf-card golf-gear${top ? " golf-top" : ""}${c.ranked ? "" : " golf-dim"}${newBadge ? " has-new-today" : ""}" data-id="${esc(c.id)}" data-category="${esc(catOf(c))}">
        ${newBadge}
        ${top ? `<div class="golf-ribbon">#${c.top_rank} Top pick</div>` : ""}
        ${thumb(c)}
        <div class="golf-body">
          <div class="chip-row golf-chips">
            <span class="badge ${GRADE_CHIP[c.grade] || "flag-muted"}">${esc(c.grade || "—")}</span>
            ${c.rank ? `<span class="badge category-chip">Rank ${esc(c.rank)}</span>` : ""}
            ${catOf(c) ? `<span class="badge golf-cat">${esc(catOf(c))}</span>` : ""}
            ${siteLabel(c) ? `<span class="badge golf-site">${esc(siteLabel(c))}</span>` : ""}
            ${/^left/i.test(String(c.hand || "")) ? '<span class="badge golf-lefty">LEFT-HANDED</span>' : ""}
            ${notSeenBadge(c)}
            ${c.pending ? '<span class="badge golf-pending-badge">PENDING</span>' : ""}
            ${/^private(?!\s*\/\s*unspecified)/i.test(c.seller_type || "") ? '<span class="badge private-badge">Private</span>' : ""}
            ${status ? `<span class="status-pill">${esc(status)}</span>` : ""}
          </div>
          <p class="golf-title">${esc(c.title || "—")}</p>
          <div class="golf-price">${price(c.price)}</div>
          <div class="golf-ship muted">${esc(ship)}</div>
          ${c.screen_reason ? `<p class="golf-avoid-reason"><span class="label">Screened:</span> ${esc(c.screen_reason)}</p>` : ""}
          <dl class="golf-specs">
            <dt>Seller</dt><dd>${esc(c.seller_type || "—")}</dd>
            <dt>Location</dt><dd>${esc((c.location || "—") + dist)}</dd>
            <dt>Condition</dt><dd>${esc(c.condition || "—")}</dd>
            <dt>Hand</dt><dd>${esc(hand)}</dd>
            ${shaft ? `<dt>Shaft</dt><dd>${esc(shaft)}</dd>` : ""}
            ${!isUnknown(c.loft) ? `<dt>Loft</dt><dd>${esc(c.loft)}</dd>` : ""}
          </dl>
          ${c.notes ? `<p class="golf-value"><span class="label">Maggie:</span> ${esc(c.notes)}</p>` : ""}
          ${linked}
          ${flags ? `<div class="golf-flags">${flags}</div>` : ""}
          <div class="golf-foot"><span class="golf-hist">${seen}</span>${link}</div>
        </div>
      </article>`;
  }

  function purchaseNote(g) {
    const p = g.purchased_irons;
    if (!p) return "";
    const item = p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.item)}</a>` : esc(p.item);
    return `<div class="golf-purchase"><strong>Iron-set hunt finished.</strong> ${item} — ${price(p.price)}, ${esc(p.source || "")}; purchased by ${esc(p.purchased_by || "—")} on ${esc(p.purchased_on || "—")} (recorded by Maggie). <span class="muted">${esc(p.note || "")}</span></div>`;
  }

  function renderSection(data) {
    const g = data && data.golfCompanions;
    if (!g || !Array.isArray(g.listings)) {
      return `<section class="golf-section"><h3>Golf Gear</h3><p class="empty-state">No golf companion-gear data yet.</p></section>`;
    }
    const shown = shownListings(g);
    const byId = new Map(shown.map((c) => [c.id, c]));
    const top = (g.top_3 || []).map((id) => byId.get(id)).filter(Boolean);
    const topIds = new Set(top.map((c) => c.id));
    const ranked = shown.filter((c) => c.ranked && !topIds.has(c.id));
    /* Shown but not in Maggie's ranking (e.g. new local Facebook finds): no rank is invented; listed after the ranked ones. */
    const unranked = shown.filter((c) => !c.ranked && c.bucket === "unranked");
    /* Top 10 = the first 10 shown cards in display order (Top 3, then More ranked). Only these can get NEW. */
    const top10Ids = new Set(top.concat(ranked).slice(0, 10).map((c) => c.id));
    const inTop10 = (c) => top10Ids.has(c.id);
    const screened = shown.filter((c) => c.bucket === "screened");
    const other = shown.filter((c) => c.bucket === "other");
    const bn = g.brand_narrowing;
    const noBag = !shown.some((c) => c.category === "bag");
        const rule = bn && bn.rule && typeof bn.rule === "object" ? bn.rule : null;
    const targetList = !!(bn && bn.target_models) || !!(rule && rule.putters && /Spider/i.test(String(rule.putters)));
    const trackedN = (bn && bn.counts && bn.counts.tracked) || (bn && bn.tracked_total) || shown.length + (bn && bn.hidden || 0);
    const brandNote = !bn ? "" : targetList
      ? `<div class="golf-diff golf-brand-note"><strong>Target list (as Maggie recorded it from Michael, ${esc((rule && rule.applied_on) || "2026-12-10")}):</strong> TaylorMade Spider putters · right-handed TaylorMade SIM2 Max drivers · right-handed TaylorMade SIM2 Max 3-woods and 5-woods (regular flex preferred; stiff/senior OK) · TaylorMade FlexTech bags. Showing ${shown.length} of ${trackedN} tracked listings; ${bn.hidden || 0} others stay tracked but hidden.${bn.local_note ? ` ${esc(bn.local_note)}` : ""}</div>`
      : `<div class="golf-diff golf-brand-note"><strong>Brand filter:</strong> drivers TaylorMade SIM2 or newer only · bags TaylorMade only · putters any brand · woods/hybrids TaylorMade only. Showing ${shown.length} of ${(bn.counts && bn.counts.tracked) || shown.length + (bn.hidden || 0)} tracked listings; ${bn.hidden || 0} others stay tracked but hidden.${noBag ? " No TaylorMade bag found yet." : ""}</div>`;
    const k = g.counts || {};
    const grades = k.grades_ranked || {};
    const gradeChips = GRADES.filter((x) => grades[x] || x === "STRONG" || x === "FAIR" || x === "WEAK" || x === "EXCEPTIONAL")
      .map((x) => `<span class="badge ${GRADE_CHIP[x]}">${x} ${grades[x] || 0}</span>`).join(" ");
    const byCat = k.by_category_shown || k.by_category_ranked || {};
    const filters = [`<button type="button" class="golf-filter is-on" data-golf-cat="">All shown <span class="muted">${shown.length}</span></button>`]
      .concat(CATS.map((c) => `<button type="button" class="golf-filter" data-golf-cat="${esc(c)}">${esc(c)} <span class="muted">${byCat[c] || 0}</span></button>`)).join("");
    const best = Object.entries(g.best_per_category || {}).map(([cat, id]) => {
      const c = byId.get(id);
      return c ? `<li><span class="badge golf-cat">${esc(cat)}</span> #${esc(c.rank)} ${esc(c.title)} · ${price(c.price)} · ${esc(c.grade)}</li>` : "";
    }).join("");
    const d = g.diff || {};
    const diff = d.baseline
      ? `<div class="golf-diff"><strong>First companion-gear run</strong> (${esc(MartinData.formatTs(d.run))}). All ${k.total_tracked || 0} ids are new to this hunt and are not compared with the iron-set runs; new listings, price changes and sold items will show from the next run.</div>`
      : `<div class="golf-diff"><strong>Changes since ${esc(MartinData.formatTs(d.prev_run))}:</strong> ${(d.new || []).length} new · ${(d.price_changes || []).length} price changes · ${(d.removed || []).length + (d.dropped || []).length} sold/removed</div>`;
    const notes = (g.run_notes || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const notChecked = (g.sources_not_checked || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const bench = ((g.market_notes || {}).benchmarks_2026_12_08 || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const irons = data && data.golfIrons;
    return `
      <section class="golf-section golf-companions" aria-label="Golf Gear">
        <div class="golf-head">
          <div>
            <h3>Golf Gear <span class="muted golf-sub">· ${g.brand_narrowing && g.brand_narrowing.target_models ? "Spider putters, SIM2 Max drivers, SIM2 Max 3-woods and 5-woods, FlexTech bags" : "drivers, woods/hybrids, putters and bags"} · ${esc(g.search_base || "Las Vegas")} first</span></h3>
            <div class="strip-meta">
              <span>Latest run <strong>${esc(MartinData.formatTs(g.updated_at))}</strong></span>
              <span><strong>${k.shown || 0}</strong> listings · ${k.ranked || 0} ranked${unranked.length ? ` · ${unranked.length} not yet ranked (local Facebook finds, listed after the ranked ones)` : ""} · ${k.screened_shown || 0} screened${k.folded ? ` · ${k.folded} duplicate${k.folded === 1 ? "" : "s"} merged` : ""}</span>
            </div>
            <div class="chip-row golf-grade-row"><span class="muted">Ranked grades:</span> ${gradeChips}</div>
          </div>
        </div>
        ${purchaseNote(g)}
        ${brandNote}
        ${diff}
        ${best ? `<div class="golf-best"><strong>Best per category</strong><ul>${best}</ul></div>` : ""}
        <div class="chip-row golf-filters" role="group" aria-label="Filter by category">${filters}</div>
        <h4 class="golf-h4">Top 3</h4>
        <div class="golf-grid golf-grid-top">${top.map((c) => card(c, { top: true, inTop10: inTop10(c) })).join("") || '<p class="empty-state">No top picks this run.</p>'}</div>
        <h4 class="golf-h4">More ranked listings <span class="muted">(${ranked.length})</span></h4>
        <div class="golf-grid">${ranked.map((c) => card(c, { inTop10: inTop10(c) })).join("")}</div>
        ${unranked.length ? `<h4 class="golf-h4" id="golf-unranked">Not yet ranked by Maggie <span class="muted">(${unranked.length})</span></h4>
        <p class="muted golf-unranked-note">New local Facebook Spider putters from today's sweep. Maggie has not placed them in her ranked list, so no rank is shown; they follow the ranked listings in the order her daily file gives them. Grades are hers.</p>
        <div class="golf-grid">${unranked.map((c) => card(c)).join("")}</div>` : ""}
        ${other.length ? `
        <details class="golf-other">
          <summary>Also tracked, not placed by Maggie <span class="muted">(${other.length})</span></summary>
          <div class="golf-grid">${other.map((c) => card(c)).join("")}</div>
        </details>` : ""}
        ${screened.length ? `
        <details class="golf-other">
          <summary>Screened, not ranked: out of area, out of scope, sold, unverified or avoid <span class="muted">(${screened.length})</span></summary>
          <div class="golf-grid">${screened.map((c) => card(c)).join("")}</div>
        </details>` : ""}
        ${notes || notChecked || bench ? `
        <details class="golf-other">
          <summary>Maggie's run notes, price benchmarks and sources not checked</summary>
          ${notes ? `<ul class="golf-notes">${notes}</ul>` : ""}
          ${bench ? `<p class="muted"><strong>Maggie's price benchmarks (12-08):</strong></p><ul class="golf-notes">${bench}</ul>` : ""}
          ${notChecked ? `<p class="muted"><strong>Not checked / blocked:</strong></p><ul class="golf-notes">${notChecked}</ul>` : ""}
        </details>` : ""}
        ${irons && global.MarketplaceGolf ? `
        <details class="golf-other golf-iron-history" data-golf-history>
          <summary>History: finished iron-set hunt <span class="muted">(final run ${esc(MartinData.formatTs(irons.updated_at))} · ${irons.counts && irons.counts.total != null ? irons.counts.total : "—"} iron listings · separate ranking, not part of the gear hunt)</span></summary>
          <div class="golf-history-body"><p class="muted">Open to load the archived iron-set list.</p></div>
        </details>` : ""}
      </section>`;
  }

  function homeHtml(data) {
    const g = data && data.golfCompanions;
    if (!g || !Array.isArray(g.listings)) return "";
    const byId = new Map(shownListings(g).map((c) => [c.id, c]));
    const top = (g.top_3 || []).map((id) => byId.get(id)).filter(Boolean);
    const k = g.counts || {};
    const grades = k.grades_ranked || {};
    const cards = top.map((c) => `
      <a class="listing-card golf-home-card" href="${esc(c.url || "#/marketplace")}" target="_blank" rel="noopener">
        <p class="title">#${c.top_rank} ${esc(c.title)}</p>
        <div class="price">${price(c.price)}</div>
        <div class="sub">${esc(catOf(c))}</div>
        <div class="sub">${esc(c.seller_type || "—")} · ${esc(c.location || "—")}</div>
        <div class="chip-row"><span class="badge ${GRADE_CHIP[c.grade] || "fair"}">${esc(c.grade || "")}</span><span>Listing ↗</span></div>
      </a>`).join("");
    const p = g.purchased_irons;
    return `
      <div class="strip-meta">
        <span>Golf Gear · ${g.brand_narrowing && g.brand_narrowing.target_models ? "Spider putters, SIM2 Max drivers, SIM2 Max 3- and 5-woods, FlexTech bags" : "drivers, woods/hybrids, putters, bags"}</span>
        <span><strong>${k.ranked || 0}</strong> ranked · ${grades.STRONG || 0} Strong · ${grades.FAIR || 0} Fair</span>
        <span>${esc(MartinData.formatTs(g.updated_at))}</span>
      </div>
      ${p ? `<div class="stat-row"><span>Irons done: <strong>${esc(p.item)}</strong> · ${price(p.price)} (${esc(p.purchased_on || "")})</span></div>` : ""}
      <p class="strip-line"><span class="label">Top 3</span> · <a href="#/marketplace">See all golf gear →</a></p>
      <div class="cards">${cards}</div>
      <p class="muted golf-cars-note">Car search paused — no vehicles tracked.</p>`;
  }

  /* Category filters (ranked + top cards) and lazy iron-history render. */
  if (!global.__golfGearWired) {
    global.__golfGearWired = true;
    document.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest(".golf-companions .golf-filter");
      if (!b) return;
      const sec = b.closest(".golf-companions");
      const cat = b.getAttribute("data-golf-cat") || "";
      sec.querySelectorAll(".golf-filter").forEach((x) => x.classList.toggle("is-on", x === b));
      sec.querySelectorAll(".golf-grid-top > .golf-gear, .golf-companions > .golf-grid > .golf-gear").forEach((el) => {
        el.hidden = !!cat && el.getAttribute("data-category") !== cat;
      });
    });
    document.addEventListener("toggle", (e) => {
      const d = e.target;
      if (!d || !d.matches || !d.matches("details[data-golf-history]") || !d.open || d.dataset.loaded) return;
      d.dataset.loaded = "1";
      const body = d.querySelector(".golf-history-body");
      if (body && global.MarketplaceGolf && global.MartinData) body.innerHTML = MarketplaceGolf.renderSection(MartinData.DATA || global.DATA || {}, { history: true });
    }, true);
  }

  global.MarketplaceGolfGear = { renderSection, homeHtml };
})(window);
