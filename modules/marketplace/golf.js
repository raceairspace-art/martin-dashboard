/* Marketplace — Golf Irons section (MarketPlaceMaggie). Reads data/marketplace/golf-irons.json
   (made by scripts/ingest_golf_irons.py). Independent of the car pause switch. Every price,
   grade and value note is shown exactly as Maggie's files give it; no photos are invented. */
(function (global) {
  const GRADES = ["EXCEPTIONAL", "STRONG", "FAIR", "WEAK", "AVOID"];
  const GRADE_CHIP = { EXCEPTIONAL: "exceptional", STRONG: "strong", FAIR: "fair", WEAK: "weak", AVOID: "weak golf-avoid" };
  const STATUS_LABEL = {
    active: "", active_avoid: "Avoid", out_of_stock: "Out of stock", link_unverified: "Link unverified",
    sold: "Sold", removed: "Removed", sold_or_removed: "Sold / removed", over_budget: "Over budget",
  };

  const esc = (s) => MartinData.escapeHtml(s);
  function money2(n) {
    if (n == null || n === "" || Number.isNaN(Number(n))) return "—";
    const v = Number(n);
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }
  function moneyOr(n) {
    const m = money2(n);
    return m !== "—" || n == null || n === "" ? m : esc(String(n));
  }
  function isUnknown(s) { return !s || /^unknown\b/i.test(String(s).trim()); }

  /* Site label from Maggie's source field (falls back to the id prefix). */
  function siteLabel(c) {
    const src = String(c.source || "").toLowerCase();
    const id = String(c.id || "");
    if (src.startsWith("facebook") || id.startsWith("fb-")) return "Facebook Marketplace";
    if (src.startsWith("offerup") || id.startsWith("ou-")) return "OfferUp";
    if (src.startsWith("2nd swing") || id.startsWith("2s-")) return "2nd Swing";
    if (src.startsWith("play it again") || id.startsWith("pias-")) return "Play It Again Sports";
    if (src.startsWith("global golf") || id.startsWith("gg-")) return "Global Golf";
    if (src.startsWith("craigslist") || id.startsWith("cl-")) return "Craigslist";
    if (src.startsWith("ebay") || id.startsWith("ebay-")) return "eBay";
    if (src.startsWith("golf depot usa") || id.startsWith("gdusa-")) return "Golf Depot USA";
    return c.source || "";
  }

  function photo(c) {
    if (Array.isArray(c.photos) && c.photos[0]) return c.photos[0];
    return c.image_url || c.image || null;
  }
  function mono(c) {
    const w = String(c.model || "").split(/[\s/]+/).filter((x) => /^[A-Za-z]/.test(x));
    return ((w[0] || "G")[0] + (w[1] || "I")[0]).toUpperCase();
  }

  function benchmarkLine(c, bench) {
    const tot = c.total_est != null ? Number(c.total_est) : null;
    if (tot == null || Number.isNaN(tot) || !bench) return "";
    const d = bench - tot;
    const cls = d > 0 ? "golf-under" : "golf-over";
    const txt = d > 0 ? `${money2(d)} under` : d < 0 ? `${money2(-d)} over` : "at";
    return `<span class="golf-bench ${cls}">${txt} $${bench} new SIM2 Max</span>`;
  }

  function historyHint(c) {
    const h = (c.price_history || []).filter((x) => x && x.price != null);
    const first = c.first_seen ? MartinData.formatDate(c.first_seen) : "—";
    const prior = c.prior_price != null && h.length < 2 ? ` · prior ask ${money2(c.prior_price)}` : "";
    if (h.length < 2) return `First seen ${esc(first)} · 1 price point${prior}`;
    const a = h[0], b = h[h.length - 1];
    const d = Number(b.price) - Number(a.price);
    const dir = d < 0 ? `↓ ${money2(-d)}` : d > 0 ? `↑ ${money2(d)}` : "unchanged";
    return `First seen ${esc(first)} · ${money2(a.price)} → ${money2(b.price)} (${dir}, ${h.length} points)`;
  }

  function changeBadges(c) {
    const map = { new: ["NEW", "flag-warn"], price_changes: ["Price changed", "flag-warn"], status_changes: ["Status changed", "flag-warn"], grade_changes: ["Grade changed", "flag-muted"] };
    return (c.changes || []).map((k) => map[k] ? `<span class="badge ${map[k][1]}">${map[k][0]}</span>` : "").join("");
  }

  function notSeenBadge(c) {
    const flags = (c.flags || []).map((f) => String(f));
    const two = flags.find((f) => /2 consecutive|availability doubtful/i.test(f));
    const today = flags.find((f) => /not seen in \d{4}-\d{2}-\d{2}/i.test(f) && !/consecutive/i.test(f));
    if (two) return `<span class="badge golf-unseen-2" title="${esc(two)}">Not seen 2 days</span>`;
    if (today) return `<span class="badge golf-unseen" title="${esc(today)}">Not seen today</span>`;
    return "";
  }

  function card(c, bench, opts) {
    opts = opts || {};
    const top = opts.top && c.top_rank;
    const src = photo(c);
    const thumb = src
      ? `<div class="golf-thumb"><img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></div>`
      : `<div class="golf-thumb placeholder" aria-hidden="true"><span>${esc(mono(c))}</span></div>`;
    const status = STATUS_LABEL[c.status] != null ? STATUS_LABEL[c.status] : c.status;
    const ship = isUnknown(c.shipping) ? "Shipping: not stated" : `Shipping: ${c.shipping}`;
    const totalNote = c.total_est != null && Number(c.total_est) !== Number(c.ask_price)
      ? ` <span class="golf-total">est. total ${money2(c.total_est)}</span>` : "";
    const dist = c.distance_mi != null && !String(c.location || "").includes("mi") ? ` · ${c.distance_mi} mi` : "";
    const clubs = [c.included_clubs, c.n_clubs ? `${c.n_clubs} clubs` : null, c.hand && !isUnknown(c.hand) ? `${c.hand}-handed` : (c.hand ? "hand not stated" : null)].filter(Boolean).join(" · ");
    const shafts = [c.shafts, c.flex && !isUnknown(c.flex) ? `${c.flex} flex` : null].filter(Boolean).join(" · ");
    const link = c.url
      ? `<a class="golf-link" href="${esc(c.url)}" target="_blank" rel="noopener">View on ${esc(siteLabel(c) || "site")} ↗</a>${c.link_verified === false ? ' <span class="badge flag-muted">link unverified</span>' : ""}`
      : `<span class="muted">No link</span>`;
    const linkedHtml = (c.linked_listings || []).map((l) => {
      const where = siteLabel(l) || "another site";
      const bits = [money2(l.ask_price), l.location].filter((x) => x && x !== "—").join(" · ");
      const a = l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(where)} ↗</a>` : esc(where);
      return l.unconfirmed
        ? `<p class="golf-linked golf-linked-maybe">🔗 Possibly the same set, also listed on ${a}${bits ? ` (${esc(bits)})` : ""}. Seller names differ, so Maggie has not confirmed the cross-post. Shown once.</p>`
        : `<p class="golf-linked">🔗 Same set also listed on ${a}${bits ? ` (${esc(bits)})` : ""} — shown once.</p>`;
    }).join("");
    const completeHtml = c.complete_set === true && Array.isArray(c.complete_set_clubs) && c.complete_set_clubs.length
      ? `<details class="golf-complete-list"><summary>Complete set contents (${c.complete_set_clubs.length} listed${c.complete_set_bag ? " + bag" : ""})</summary><ul>${c.complete_set_clubs.map((x) => `<li>${esc(x)}</li>`).join("")}${c.complete_set_bag ? `<li><strong>Bag:</strong> ${esc(c.complete_set_bag)}</li>` : ""}</ul></details>`
      : "";
    const flags = (c.flags || []).slice(0, 4).map((f) => `<span class="golf-flag">${esc(f)}</span>`).join("");
    return `
      <article class="golf-card${top ? " golf-top" : ""}${c.ranked ? "" : " golf-dim"}${c.pending ? " golf-pending" : ""}" data-id="${esc(c.id)}">
        ${top ? `<div class="golf-ribbon">#${c.top_rank} Top pick</div>` : ""}
        ${thumb}
        <div class="golf-body">
          <div class="chip-row golf-chips">
            <span class="badge ${GRADE_CHIP[c.grade] || "fair"}">${esc(c.grade || "—")}</span>
            ${c.rank ? `<span class="badge category-chip">Rank ${c.rank}</span>` : ""}
            ${siteLabel(c) ? `<span class="badge golf-site">${esc(siteLabel(c))}</span>` : ""}
            ${/^left/i.test(String(c.hand || "")) ? '<span class="badge golf-lefty" title="Left-handed clubs">LEFT-HANDED</span>' : ""}
            ${notSeenBadge(c)}
            ${c.complete_set === true ? '<span class="badge golf-complete" title="Maggie\'s complete_set flag: driver/woods + irons + putter + bag">COMPLETE SET</span>' : ""}
            ${c.pending ? '<span class="badge golf-pending-badge">PENDING</span>' : ""}
            ${/(^|[\s:-])scam/i.test([c.avoid_reason, ...(c.flags || [])].filter(Boolean).join(" ")) ? '<span class="badge golf-scam">SCAM-RISK</span>' : ""}
            ${/^private/i.test(c.seller_type || "") ? '<span class="badge private-badge">Private</span>' : ""}
            ${status ? `<span class="status-pill">${esc(status)}</span>` : ""}
            ${changeBadges(c)}
          </div>
          <p class="golf-title">${esc([/^\d{4}$/.test(String(c.year || "").trim()) ? String(c.year).trim() : null, c.model].filter(Boolean).join(" "))}</p>
          <div class="golf-price">${money2(c.ask_price)}${totalNote} ${benchmarkLine(c, bench)}</div>
          <div class="golf-ship muted">${esc(ship)}</div>
          ${top && c.top_reason ? `<p class="golf-reason">${esc(c.top_reason)}</p>` : ""}
          ${c.pending && c.pending_reason ? `<p class="golf-pending-reason"><span class="label">PENDING:</span> ${esc(c.pending_reason)}</p>` : (c.pending ? `<p class="golf-pending-reason"><span class="label">PENDING</span></p>` : "")}
          ${c.avoid_reason ? `<p class="golf-avoid-reason"><span class="label">Not ranked:</span> ${esc(c.avoid_reason)}</p>` : ""}
          <dl class="golf-specs">
            <dt>Seller</dt><dd>${esc(c.seller_type || "—")}</dd>
            <dt>Location</dt><dd>${esc((c.location || "—") + dist)}</dd>
            <dt>Condition</dt><dd>${esc(c.condition || "—")}</dd>
            <dt>Shafts</dt><dd>${esc(shafts || "—")}</dd>
            <dt>Clubs</dt><dd>${esc(clubs || "—")}</dd>
          </dl>
          ${c.value_vs_sim2_max_650 ? `<p class="golf-value"><span class="label">Value vs $650:</span> ${esc(c.value_vs_sim2_max_650)}</p>` : ""}
          ${completeHtml}
          ${linkedHtml}
          ${flags ? `<div class="golf-flags">${flags}</div>` : ""}
          <div class="golf-foot"><span class="golf-hist">${historyHint(c)}</span>${link}</div>
        </div>
      </article>`;
  }

  function diffPanel(g) {
    const d = g.diff || {};
    const fmtRun = (x) => (x ? esc(String(x).includes("T") ? MartinData.formatTs(x) : MartinData.formatDate(x)) : "—");
    if (d.baseline) {
      return `<div class="golf-diff"><strong>Changes since last run:</strong> first run (${fmtRun(d.run)}). All ${d.new ? d.new.length : 0} listings are the baseline; new listings, price changes and sold/removed will show from the next daily run.</div>`;
    }
    const li = [];
    (d.new || []).forEach((e) => li.push(`<li><span class="badge flag-warn">NEW</span> ${esc(e.model)} · ${money2(e.ask_price)} · ${esc(e.grade || "")}</li>`));
    (d.price_changes || []).forEach((e) => li.push(`<li><span class="badge flag-warn">Price</span> ${esc(e.model)} · ${moneyOr(e.from)} → ${moneyOr(e.to)}</li>`));
    (d.status_changes || []).forEach((e) => li.push(`<li><span class="badge flag-warn">Status</span> ${esc(e.model)} · ${esc(e.from)} → ${esc(e.to)}${e.why ? ` <span class="muted">(${esc(e.why)})</span>` : ""}</li>`));
    (d.grade_changes || []).forEach((e) => li.push(`<li><span class="badge flag-muted">Grade</span> ${esc(e.model)} · ${esc(e.from)} → ${esc(e.to)}</li>`));
    (d.removed || []).forEach((e) => li.push(`<li><span class="badge flag-muted">Sold/removed</span> ${esc(e.model)} · last ${money2(e.last_price)}</li>`));
    (d.folded || []).forEach((e) => li.push(`<li><span class="badge flag-muted">Folded into duplicate</span> ${esc(e.model)} · ${money2(e.ask_price)} now shown on ${esc(e.into)}${e.unconfirmed ? " (unconfirmed)" : ""}</li>`));
    (d.dropped || []).forEach((e) => li.push(`<li><span class="badge flag-muted">Gone</span> ${esc(e.model)} · last ${money2(e.last_price)} (no longer on the watchlist)</li>`));
    const parts = [["new", "new"], ["price_changes", "price changes"], ["status_changes", "status changes"], ["grade_changes", "grade changes"], ["removed", "sold/removed"], ["folded", "folded into a duplicate"], ["dropped", "gone"]]
      .filter(([k]) => (d[k] || []).length).map(([k, lab]) => `${d[k].length} ${lab}`).join(" · ");
    const head = `<strong>Changes since ${fmtRun(d.prev_run)}:</strong> `;
    if (!li.length) return `<div class="golf-diff">${head}no new listings, price changes or status changes.</div>`;
    if (li.length > 8) return `<details class="golf-diff"><summary>${head}${esc(parts)} <span class="muted">(show list)</span></summary><ul>${li.join("")}</ul></details>`;
    return `<div class="golf-diff">${head}${esc(parts)}<ul>${li.join("")}</ul></div>`;
  }

  function renderSection(data, opts) {
    opts = opts || {};
    const hist = !!opts.history;
    const g = data && data.golfIrons;
    if (!g || !Array.isArray(g.listings)) {
      return `<section class="golf-section"><h3>Golf Irons</h3><p class="empty-state">No golf irons data yet.</p></section>`;
    }
    const bench = Number(g.benchmark_new_sim2_max) || null;
    const byId = new Map(g.listings.map((c) => [c.id, c]));
    const top = (g.top_3 || []).map((id) => byId.get(id)).filter(Boolean);
    const topIds = new Set(top.map((c) => c.id));
    const ranked = g.listings.filter((c) => c.ranked && !topIds.has(c.id));
    const bucket = (c) => c.bucket || (c.ranked ? "ranked" : "avoid");
    const other = g.listings.filter((c) => bucket(c) === "avoid");
    const tracked = g.listings.filter((c) => bucket(c) === "other");
    const removed = g.listings.filter((c) => bucket(c) === "removed");
    const shownCount = g.counts && g.counts.total != null ? g.counts.total : g.listings.length - removed.length;
    const counts = (g.counts && g.counts.by_grade) || {};
    const gradeChips = GRADES.map((k) => `<span class="badge ${GRADE_CHIP[k]}">${k} ${counts[k] || 0}</span>`).join(" ");
    const mn = g.market_notes || {};
    const used = mn.used_sim2_max_avg_sold;
    const market = used && used.value != null
      ? `<span>Used SIM2 Max avg sold <strong>${money2(used.value)}</strong>${used.source ? ` <span class="muted">(${esc(used.source)})</span>` : ""}</span>` : "";
    const notes = (g.run_notes || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const notChecked = (g.sources_not_checked || []).map((n) => `<li>${esc(n)}</li>`).join("");
    return `
      <section class="golf-section${hist ? " golf-history" : ""}" aria-label="${hist ? "Finished iron-set hunt (history)" : "Golf Irons"}">
        <div class="golf-head">
          <div>
            ${hist
              ? `<h3>Finished iron-set hunt <span class="muted golf-sub">· history only · final run ${esc(MartinData.formatTs(g.updated_at))} · ranks below are the old iron ranking</span></h3>`
              : `<h3>Golf Irons <span class="muted golf-sub">· forgiving game-improvement sets · ${esc(g.search_base || "Las Vegas")} first</span></h3>`}
            <div class="strip-meta">
              <span>Latest run <strong>${esc(MartinData.formatTs(g.updated_at))}</strong></span>
              <span>Benchmark: <strong>$${bench || "—"}</strong> new SIM2 Max</span>
              ${market}
              <span><strong>${shownCount}</strong> listings · ${(g.counts && g.counts.ranked) || 0} ranked${g.counts && g.counts.linked_cross_listings ? ` · ${g.counts.linked_cross_listings} cross-listing merged` : ""}</span>
            </div>
            <div class="chip-row golf-grade-row">${gradeChips}</div>
          </div>
        </div>
        ${diffPanel(g)}
        <h4 class="golf-h4">${hist ? "Final iron top 3 (history)" : "Top 3"}</h4>
        <div class="golf-grid golf-grid-top">${top.map((c) => card(c, bench, { top: true })).join("") || '<p class="empty-state">No top picks this run.</p>'}</div>
        <h4 class="golf-h4">${hist ? "Final iron ranking" : "More ranked listings"} <span class="muted">(${ranked.length})</span></h4>
        <div class="golf-grid">${ranked.map((c) => card(c, bench)).join("")}</div>
        ${tracked.length ? `
        <details class="golf-other">
          <summary>Also tracked, not in Maggie's ranked list <span class="muted">(${tracked.length})</span></summary>
          <div class="golf-grid">${tracked.map((c) => card(c, bench)).join("")}</div>
        </details>` : ""}
        ${other.length ? `
        <details class="golf-other">
          <summary>Not ranked: weak, avoid, out of stock or unverified <span class="muted">(${other.length})</span></summary>
          <div class="golf-grid">${other.map((c) => card(c, bench)).join("")}</div>
        </details>` : ""}
        ${removed.length ? `
        <details class="golf-other">
          <summary>Sold / removed <span class="muted">(${removed.length})</span></summary>
          <div class="golf-grid">${removed.map((c) => card(c, bench)).join("")}</div>
        </details>` : ""}
        ${notes || notChecked ? `
        <details class="golf-other">
          <summary>Maggie's run notes and sources not checked</summary>
          ${notes ? `<ul class="golf-notes">${notes}</ul>` : ""}
          ${notChecked ? `<p class="muted"><strong>Not checked / blocked:</strong></p><ul class="golf-notes">${notChecked}</ul>` : ""}
        </details>` : ""}
      </section>`;
  }

  /* Compact home-strip version: top 3 as small cards. */
  function homeHtml(data) {
    const g = data && data.golfIrons;
    if (!g || !Array.isArray(g.listings)) return "";
    const byId = new Map(g.listings.map((c) => [c.id, c]));
    const top = (g.top_3 || []).map((id) => byId.get(id)).filter(Boolean);
    const bench = Number(g.benchmark_new_sim2_max) || null;
    const counts = (g.counts && g.counts.by_grade) || {};
    const d = g.diff || {};
    const changes = d.baseline
      ? "first run (baseline)"
      : `${(d.new || []).length} new · ${(d.price_changes || []).length} price changes · ${(d.removed || []).length + (d.dropped || []).length} sold/removed`;
    const cards = top.map((c) => `
      <a class="listing-card golf-home-card" href="${esc(c.url || "#/marketplace")}" target="_blank" rel="noopener">
        <p class="title">#${c.top_rank} ${esc([/^\d{4}$/.test(String(c.year || "").trim()) ? String(c.year).trim() : null, c.model].filter(Boolean).join(" "))}</p>
        <div class="price">${money2(c.ask_price)} ${benchmarkLine(c, bench)}</div>
        <div class="sub">${esc(c.included_clubs || "")}${c.n_clubs ? ` · ${c.n_clubs} clubs` : ""}</div>
        <div class="sub">${esc(c.seller_type || "—")} · ${esc(c.location || "—")}</div>
        <div class="chip-row"><span class="badge ${GRADE_CHIP[c.grade] || "fair"}">${esc(c.grade || "")}</span><span>Listing ↗</span></div>
      </a>`).join("");
    return `
      <div class="strip-meta">
        <span>Golf Irons · vs $${bench || "—"} new SIM2 Max</span>
        <span><strong>${g.counts && g.counts.total != null ? g.counts.total : g.listings.length}</strong> listings · ${counts.EXCEPTIONAL ? `${counts.EXCEPTIONAL} Exceptional · ` : ""}${counts.STRONG || 0} Strong · ${counts.FAIR || 0} Fair</span>
        <span>${esc(MartinData.formatTs(g.updated_at))}</span>
      </div>
      <div class="stat-row"><span>Since last run: <strong>${esc(changes)}</strong></span></div>
      <p class="strip-line"><span class="label">Top 3</span> · <a href="#/marketplace">See all golf irons →</a></p>
      <div class="cards">${cards}</div>
      <p class="muted golf-cars-note">Car search paused — no vehicles tracked.</p>`;
  }

  global.MarketplaceGolf = { renderSection, homeHtml };
})(window);
