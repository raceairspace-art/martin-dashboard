/* Marketplace — Electric Guitars (MarketPlaceMaggie, started 2026-12-10): guitars, guitar + amp bundles, amps.
   Reads data/marketplace/guitars.json (made by scripts/ingest_guitars.py). Every grade, rank, price, comp basis
   and flag is shown exactly as Maggie's files give it; nothing is recomputed here. Ranked listings keep her order;
   AVOID / WEAK-unranked / screened listings live in a collapsed group. Unknown shipping is never shown as free. */
(function (global) {
  const GRADES = ["EXCEPTIONAL", "STRONG", "FAIR", "WEAK", "AVOID"];
  const GRADE_CHIP = { EXCEPTIONAL: "exceptional", STRONG: "strong", FAIR: "fair", WEAK: "weak", AVOID: "weak golf-avoid" };
  const CATS = ["guitar", "guitar+amp bundle", "amp"];
  const CAT_LABEL = { guitar: "guitar", "guitar+amp bundle": "guitar + amp", amp: "amp" };
  const esc = (s) => MartinData.escapeHtml(s);

  function isUnknown(s) { return s == null || s === "" || /^unknown\b/i.test(String(s).trim()); }
  function price(p) {
    if (p == null || p === "") return "Price not stated";
    if (typeof p === "number") return "$" + p.toLocaleString("en-US", { minimumFractionDigits: p % 1 ? 2 : 0, maximumFractionDigits: 2 });
    return esc(String(p));
  }
  /* Shipping exactly as Maggie gave it. Unknown/missing => "Shipping unknown" (never free). A number is shown as a
     cost; 0 is called free only when her shipping_note says so. */
  function shipText(c) {
    const s = c.shipping, note = c.shipping_note ? String(c.shipping_note).trim() : "";
    if (s == null || s === "") return "Shipping unknown";
    if (typeof s === "number") {
      if (s > 0) return "Shipping: $" + s.toLocaleString("en-US", { minimumFractionDigits: s % 1 ? 2 : 0, maximumFractionDigits: 2 }) + (note && !/^\$/.test(note) ? " (" + note + ")" : "");
      return /free/i.test(note) ? "Shipping: " + note : "Shipping: $0 listed" + (note ? " (" + note + ")" : "");
    }
    const t = String(s).trim();
    if (/^unknown\b/i.test(t)) return "Shipping unknown" + t.slice(7);
    return "Shipping: " + t;
  }
  function siteLabel(c) {
    const src = String(c.source || "").toLowerCase();
    if (src.startsWith("facebook")) return "Facebook Marketplace";
    if (src.startsWith("craigslist")) return "Craigslist";
    if (src.startsWith("reverb")) return "Reverb";
    if (src.startsWith("guitarcenter") || src.startsWith("guitar center")) return "Guitar Center";
    if (src.startsWith("offerup")) return "OfferUp";
    if (src.startsWith("ebay")) return "eBay";
    return c.source || "";
  }
  function mono(c) {
    const w = String(c.title || "").split(/[\s/]+/).filter((x) => /^[A-Za-z]/.test(x));
    return ((w[0] || "G")[0] + (w[1] || "G")[0]).toUpperCase();
  }
  /* Only this listing's own hosted photo; otherwise the monogram placeholder. */
  function thumb(c) {
    const src = Array.isArray(c.photos) && c.photos[0] ? c.photos[0] : null;
    return src
      ? `<div class="golf-thumb has-photo"><img src="${esc(src)}" alt="${esc(c.title || "")}" loading="lazy" referrerpolicy="no-referrer" /></div>`
      : `<div class="golf-thumb placeholder" aria-hidden="true"><span>${esc(mono(c))}</span></div>`;
  }
  const specRow = (k, v) => (isUnknown(v) ? "" : `<dt>${k}</dt><dd>${esc(v)}</dd>`);

  function card(c, opts) {
    opts = opts || {};
    const top = opts.top && c.top_rank;
    const newBadge = global.MartinNewBadge ? MartinNewBadge.badgeHtml(c, !!opts.inTop10) : "";
    const dist = c.distance_mi != null ? ` · ${c.distance_mi} mi` : "";
    const flags = (c.flags || []).map((f) => `<span class="golf-flag">${esc(f)}</span>`).join("");
    const link = c.url ? `<a class="golf-link" href="${esc(c.url)}" target="_blank" rel="noopener">View on ${esc(siteLabel(c) || "site")} ↗</a>` : `<span class="muted">No link</span>`;
    const seen = [c.first_seen ? ` First seen ${esc(MartinData.formatDate(c.first_seen))}`.trim() : null,
      c.posted ? ` posted ${esc(String(c.posted).slice(0, 10))}`.trim() : null].filter(Boolean).join(" · ");
    const linked = (c.linked_listings || []).map((l) => `<p class="golf-linked">🔗 Same listing also posted on ${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(siteLabel(l) || "another site")} ↗</a>` : esc(siteLabel(l))} (${price(l.price)}) — shown once.</p>`).join("");
    const model = [c.brand, c.model].filter((x) => !isUnknown(x)).join(" ");
    return `
      <article class="golf-card golf-gear guitar-card${top ? " golf-top" : ""}${c.ranked ? "" : " golf-dim"}${newBadge ? " has-new-today" : ""}" data-id="${esc(c.id)}" data-category="${esc(c.category || "")}">
        ${newBadge}
        ${top ? `<div class="golf-ribbon">#${c.top_rank} Top pick</div>` : ""}
        ${thumb(c)}
        <div class="golf-body">
          <div class="chip-row golf-chips">
            <span class="badge ${GRADE_CHIP[c.grade] || "flag-muted"}">${esc(c.grade || "—")}</span>
            ${c.rank ? `<span class="badge category-chip">Rank ${esc(c.rank)}</span>` : ""}
            ${c.category ? `<span class="badge golf-cat">${esc(CAT_LABEL[c.category] || c.category)}</span>` : ""}
            ${siteLabel(c) ? `<span class="badge golf-site">${esc(siteLabel(c))}</span>` : ""}
            ${/^private/i.test(c.seller_type || "") ? '<span class="badge private-badge">Private</span>' : ""}
          </div>
          <p class="golf-title">${esc(c.title || "—")}</p>
          <div class="golf-price">${price(c.price)}</div>
          <div class="golf-ship muted">${esc(shipText(c))}</div>
          ${c.screen_reason ? `<p class="golf-avoid-reason"><span class="label">Screened:</span> ${esc(c.screen_reason)}</p>` : ""}
          <dl class="golf-specs">
            <dt>Seller</dt><dd>${esc(c.seller_type || "—")}</dd>
            <dt>Location</dt><dd>${esc((c.location || "—") + dist)}</dd>
            ${specRow("Model", model)}
            ${specRow("Year", c.year)}
            ${specRow("Condition", c.condition)}
            ${specRow("Hand", c.hand)}
            ${specRow("Pickups", c.pickups)}
            ${specRow("Case / bag", c.case_or_gigbag)}
            ${specRow("Amp included", c.amp_included)}
          </dl>
          ${c.comps_basis ? `<p class="golf-value"><span class="label">Comps:</span> ${esc(c.comps_basis)}</p>` : ""}
          ${c.rationale ? `<p class="golf-value"><span class="label">Maggie:</span> ${esc(c.rationale)}</p>` : ""}
          ${linked}
          ${flags ? `<div class="golf-flags">${flags}</div>` : ""}
          <div class="golf-foot"><span class="golf-hist">${seen}</span>${link}</div>
        </div>
      </article>`;
  }

  function summary(g) {
    const k = g.counts || {};
    const gr = k.grades_ranked || {};
    return GRADES.filter((x) => gr[x]).map((x) => `<span class="badge ${GRADE_CHIP[x]}">${x} ${gr[x]}</span>`).join(" ");
  }

  function renderSection(data) {
    const g = data && data.guitars;
    if (!g || !Array.isArray(g.listings)) {
      return `<section class="golf-section guitars-section"><h3>Electric Guitars</h3><p class="empty-state">No guitar data yet.</p></section>`;
    }
    const byId = new Map(g.listings.map((c) => [c.id, c]));
    const top = (g.top_3 || []).map((id) => byId.get(id)).filter(Boolean);
    const topIds = new Set(top.map((c) => c.id));
    const ranked = g.listings.filter((c) => c.ranked);
    const rest = ranked.filter((c) => !topIds.has(c.id));
    const screened = g.listings.filter((c) => !c.ranked);
    /* Top 10 = the first 10 ranked cards in Maggie's order. Only these can get NEW. */
    const top10Ids = new Set(ranked.slice(0, 10).map((c) => c.id));
    const inTop10 = (c) => top10Ids.has(c.id);
    const k = g.counts || {};
    const byCat = k.by_category_ranked || {};
    const scrGrades = k.grades_screened || {};
    const scrChips = GRADES.filter((x) => scrGrades[x]).map((x) => `<span class="badge ${GRADE_CHIP[x]}">${x} ${scrGrades[x]}</span>`).join(" ");
    const filters = [`<button type="button" class="golf-filter is-on" data-guitar-cat="">All ranked <span class="muted">${ranked.length}</span></button>`]
      .concat(CATS.map((c) => `<button type="button" class="golf-filter" data-guitar-cat="${esc(c)}">${esc(CAT_LABEL[c] || c)} <span class="muted">${byCat[c] || 0}</span></button>`)).join("");
    const best = Object.entries(g.best_per_category || {}).map(([cat, id]) => {
      const c = byId.get(id);
      return c ? `<li><span class="badge golf-cat">${esc(cat)}</span> #${esc(c.rank)} ${esc(c.title)} · ${price(c.price)} · ${esc(c.grade)}</li>` : "";
    }).join("");
    const d = g.diff || {};
    const diff = d.baseline
      ? `<div class="golf-diff"><strong>First guitar run</strong> (${esc(MartinData.formatTs(d.run))}). All ${k.total_tracked || 0} listings are new to this hunt; new listings, price changes and sold items will show from the next run.</div>`
      : `<div class="golf-diff"><strong>Changes since ${esc(MartinData.formatTs(d.prev_run))}:</strong> ${(d.new || []).length} new · ${(d.price_changes || []).length} price changes · ${(d.removed || []).length + (d.dropped || []).length} sold/removed</div>`;
    const notes = (g.run_notes || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const notChecked = (g.sources_not_checked || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const benchKey = Object.keys(g.market_notes || {}).filter((x) => /^benchmarks/.test(x)).sort().pop();
    const bench = (benchKey && Array.isArray(g.market_notes[benchKey]) ? g.market_notes[benchKey] : []).map((n) => `<li>${esc(n)}</li>`).join("");
    const crit = g.criteria || {};
    return `
      <section class="golf-section guitars-section" id="guitars-section" aria-label="Electric Guitars">
        <div class="golf-head">
          <div>
            <h3>Electric Guitars <span class="muted golf-sub">· guitars, guitar + amp bundles, amps · ${esc(g.search_base || "Las Vegas")} first, shipped deals included</span></h3>
            <div class="strip-meta">
              <span>Latest run <strong>${esc(MartinData.formatTs(g.updated_at))}</strong></span>
              <span><strong>${k.total_tracked || 0}</strong> tracked · ${ranked.length} ranked · ${screened.length} screened / unranked${k.folded ? ` · ${k.folded} duplicate${k.folded === 1 ? "" : "s"} merged` : ""}</span>
            </div>
            <div class="chip-row golf-grade-row"><span class="muted">Ranked grades:</span> ${summary(g)}</div>
          </div>
        </div>
        ${crit.requested_by ? `<div class="golf-diff golf-brand-note"><strong>Looking for:</strong> ${esc(crit.item || "")}. Right-handed assumed. ${esc(crit.budget ? "Budget: " + crit.budget + "." : "")} Hand, pickups and case are often not stated in listings; check before buying.</div>` : ""}
        ${diff}
        ${best ? `<div class="golf-best"><strong>Best per category</strong><ul>${best}</ul></div>` : ""}
        <div class="chip-row golf-filters" role="group" aria-label="Filter guitars by category">${filters}</div>
        <h4 class="golf-h4">Top 3</h4>
        <div class="golf-grid golf-grid-top">${top.map((c) => card(c, { top: true, inTop10: inTop10(c) })).join("") || '<p class="empty-state">No top picks this run.</p>'}</div>
        <h4 class="golf-h4">More ranked listings <span class="muted">(${rest.length})</span></h4>
        <div class="golf-grid">${rest.map((c) => card(c, { inTop10: inTop10(c) })).join("")}</div>
        ${screened.length ? `
        <details class="golf-other">
          <summary>AVOID, weak and screened listings, not ranked <span class="muted">(${screened.length})</span> ${scrChips}</summary>
          <div class="golf-grid">${screened.map((c) => card(c)).join("")}</div>
        </details>` : ""}
        ${notes || notChecked || bench ? `
        <details class="golf-other">
          <summary>Maggie's run notes, price benchmarks and sources not checked</summary>
          ${notes ? `<ul class="golf-notes">${notes}</ul>` : ""}
          ${bench ? `<p class="muted"><strong>Maggie's price benchmarks${benchKey ? " (" + esc(benchKey.replace(/^benchmarks_/, "").replace(/_/g, "-")) + ")" : ""}:</strong></p><ul class="golf-notes">${bench}</ul>` : ""}
          ${notChecked ? `<p class="muted"><strong>Not checked / blocked:</strong></p><ul class="golf-notes">${notChecked}</ul>` : ""}
        </details>` : ""}
      </section>`;
  }

  /* Small homepage summary: one line of counts plus the top 3 as links. */
  function homeHtml(data) {
    const g = data && data.guitars;
    if (!g || !Array.isArray(g.listings)) return "";
    const byId = new Map(g.listings.map((c) => [c.id, c]));
    const top = (g.top_3 || []).map((id) => byId.get(id)).filter(Boolean);
    const k = g.counts || {};
    const gr = k.grades_ranked || {};
    const items = top.map((c) => `<a class="listing-card golf-home-card" href="${esc(c.url || "#/marketplace")}" target="_blank" rel="noopener">
        <p class="title">#${c.top_rank} ${esc(c.title)}</p>
        <div class="price">${price(c.price)}</div>
        <div class="sub">${esc(siteLabel(c))} · ${esc(c.location || "—")}</div>
        <div class="chip-row"><span class="badge ${GRADE_CHIP[c.grade] || "fair"}">${esc(c.grade || "")}</span><span>Listing ↗</span></div>
      </a>`).join("");
    return `
      <div class="strip-meta" style="margin-top:14px">
        <span>Electric Guitars</span>
        <span><strong>${k.ranked || 0}</strong> ranked · ${gr.STRONG || 0} Strong · ${gr.FAIR || 0} Fair · ${gr.WEAK || 0} Weak</span>
        <span>${esc(MartinData.formatTs(g.updated_at))}</span>
      </div>
      <p class="strip-line"><span class="label">Guitar top 3</span> · <a href="#/marketplace">See all guitars →</a></p>
      <div class="cards">${items}</div>`;
  }

  if (!global.__guitarsWired) {
    global.__guitarsWired = true;
    document.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest(".guitars-section .golf-filter");
      if (!b) return;
      const sec = b.closest(".guitars-section");
      const cat = b.getAttribute("data-guitar-cat") || "";
      sec.querySelectorAll(".golf-filter").forEach((x) => x.classList.toggle("is-on", x === b));
      sec.querySelectorAll(".golf-grid-top > .golf-gear, .guitars-section > .golf-grid > .golf-gear").forEach((el) => {
        el.hidden = !!cat && el.getAttribute("data-category") !== cat;
      });
    });
  }

  global.MarketplaceGuitars = { renderSection, homeHtml };
})(window);
