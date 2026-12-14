/* Marketplace — Vehicle flip hunt (MarketPlaceMaggie, since 2026-12-08). Reads
   data/marketplace/vehicle-flips.json (scripts/ingest_vehicle_flips.py). Separate from the paused EV/SUV car
   search. Same card layout as Golf Gear. Every price, estimate, ROI, resale, profit, rank and note is shown
   exactly as Maggie's files give it; flip values are labeled ESTIMATES. */
(function (global) {
  const esc = (s) => MartinData.escapeHtml(s);
  const CAT_LABEL = { car_truck: "Car / truck", motorcycle: "Motorcycle", atv_utv: "ATV / UTV", rv: "RV", trailer: "Trailer", boat: "Boat", pwc: "PWC" };
  const STATUS_LABEL = { watch: "Watch (not ranked)", card_only: "Card only (not opened)", screened: "Screened", duplicate: "Duplicate" };
  const catLabel = (c) => CAT_LABEL[c] || c || "—";
  function usd(n) {
    if (n == null || n === "") return "—";
    if (typeof n !== "number") return esc(String(n));
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }
  function isUnknown(s) { return s == null || s === "" || /^unknown\b/i.test(String(s).trim()); }
  function siteLabel(c) {
    const src = String(c.source || "").toLowerCase();
    const id = String(c.id || "");
    if (src.startsWith("facebook") || id.startsWith("fb-")) return "Facebook Marketplace";
    if (src.startsWith("craigslist") || id.startsWith("cl-")) return "Craigslist";
    if (src.startsWith("offerup") || id.startsWith("ou-")) return "OfferUp";
    return c.source || "";
  }
  function photo(c) {
    if (Array.isArray(c.photos) && c.photos[0]) return c.photos[0];
    return c.photo || c.image_url || c.image || null;
  }
  function mono(c) {
    const w = [c.make, c.model].filter(Boolean).map(String);
    if (w.length) return ((w[0] || "V")[0] + (w[1] || "")[0] || "").toUpperCase();
    return String(c.title || "V").slice(0, 2).toUpperCase();
  }
  function thumb(c) {
    const src = photo(c);
    return src
      ? `<div class="golf-thumb has-photo"><img src="${esc(src)}" alt="${esc(c.title || "")}" loading="lazy" referrerpolicy="no-referrer" /></div>`
      : `<div class="golf-thumb placeholder veh-placeholder" aria-hidden="true"><span>${esc(mono(c))}</span></div>`;
  }
  function flagsHtml(f) {
    if (!f) return "";
    const items = [];
    if (Array.isArray(f)) f.forEach((x) => items.push(x));
    else Object.entries(f).forEach(([k, v]) => (Array.isArray(v) ? v : v ? [v] : []).forEach((x) => items.push(String(x).startsWith(k) ? x : `${k.replace(/_/g, " ")}: ${x}`)));
    return items.length ? `<div class="golf-flags">${items.map((x) => `<span class="golf-flag">${esc(x)}</span>`).join("")}</div>` : "";
  }
  function estimates(c) {
    const e = c.estimates;
    if (!e) return "";
    const fees = e.fees && e.fees.total != null ? `<dt>Fees (title, travel, sell/hold)</dt><dd>${usd(e.fees.total)}</dd>` : "";
    return `
      <div class="veh-est">
        <div class="veh-est-head"><span class="badge flag-muted">${esc(e.label || "ESTIMATES")}</span> <span class="muted">Maggie's flip estimates — not quotes</span></div>
        <dl class="golf-specs veh-est-grid">
          <dt>Purchase price</dt><dd>${usd(e.purchase_price)}${e.purchase_note ? ` <span class="muted">(${esc(e.purchase_note)})</span>` : ""}</dd>
          <dt>Recon cost (est.)</dt><dd>${usd(e.recon_cost)}</dd>
          <dt>Likely resale (est.)</dt><dd>${usd(e.resale_price)}</dd>
          <dt>Time to sell (est.)</dt><dd>${e.time_to_sell_days != null ? esc(String(e.time_to_sell_days)) + " days" : "—"}</dd>
          ${fees}
          <dt>Net profit (est.)</dt><dd><strong>${usd(e.net_profit)}</strong></dd>
          <dt>ROI (est.)</dt><dd><strong>${e.roi_pct != null ? esc(String(e.roi_pct)) + "%" : "—"}</strong></dd>
        </dl>
        ${e.recon_basis || e.resale_basis ? `<details class="veh-basis"><summary>How Maggie estimated it</summary>${e.recon_basis ? `<p><strong>Recon:</strong> ${esc(e.recon_basis)}</p>` : ""}${e.resale_basis ? `<p><strong>Resale:</strong> ${esc(e.resale_basis)}</p>` : ""}</details>` : ""}
      </div>`;
  }
  function card(c, opts) {
    opts = opts || {};
    const dist = c.miles_from_las_vegas != null ? ` · ${c.miles_from_las_vegas} mi from LV` : "";
    const link = c.url ? `<a class="golf-link" href="${esc(c.url)}" target="_blank" rel="noopener">View on ${esc(siteLabel(c) || "site")} ↗</a>` : `<span class="muted">No link</span>`;
    const linked = (c.linked_listings || []).map((l) => {
      const a = l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(siteLabel(l))} ↗</a>` : esc(siteLabel(l));
      const bits = [l.price != null ? usd(l.price) : null, l.location ? esc(l.location) : null].filter(Boolean).join(" · ");
      return `<p class="golf-linked">🔗 Same vehicle also posted on ${a}${bits ? ` (${bits})` : ""} — shown once.</p>`;
    }).join("");
    const roi = c.roi_pct != null ? `<span class="badge ${c.meets_25pct ? "strong" : "flag-muted"}">ROI ${esc(String(c.roi_pct))}% est.</span>` : "";
    const meets = c.meets_25pct === true ? '<span class="badge veh-meets">Meets 25% ROI target</span>' : "";
    const status = !c.ranked && STATUS_LABEL[c.status] ? `<span class="status-pill">${esc(STATUS_LABEL[c.status])}</span>` : "";
    const was = c.price_was != null ? ` <span class="muted veh-was">was ${usd(c.price_was)}</span>` : "";
    const seller = c.seller_notes ? (String(c.seller_notes).length > 260
      ? `<details class="veh-notes"><summary><span class="label">Seller notes:</span> ${esc(String(c.seller_notes).slice(0, 220))}…</summary><p>${esc(c.seller_notes)}</p></details>`
      : `<p class="golf-value"><span class="label">Seller notes:</span> ${esc(c.seller_notes)}</p>`) : "";
    return `
      <article class="golf-card veh-card${opts.top ? " golf-top" : ""}${c.ranked ? "" : " golf-dim"}${opts.newBadge ? " has-new-today" : ""}" data-id="${esc(c.id)}" data-category="${esc(c.category || "")}">
        ${opts.newBadge || ""}
        ${opts.top ? `<div class="golf-ribbon">#${esc(c.rank_overall)} Top 10</div>` : ""}
        ${thumb(c)}
        <div class="golf-body">
          <div class="chip-row golf-chips">
            ${c.rank_overall ? `<span class="badge category-chip">Rank ${esc(c.rank_overall)}</span>` : ""}
            ${c.rank_in_category ? `<span class="badge flag-muted">#${esc(c.rank_in_category)} in ${esc(catLabel(c.category))}</span>` : ""}
            <span class="badge golf-cat">${esc(catLabel(c.category))}</span>
            ${siteLabel(c) ? `<span class="badge golf-site">${esc(siteLabel(c))}</span>` : ""}
            ${roi}${meets}
            ${/^private/i.test(c.seller_type || "") ? '<span class="badge private-badge">Private</span>' : ""}
            ${status}
          </div>
          <p class="golf-title">${esc(c.title || "—")}</p>
          <div class="golf-price">${usd(c.price)}${was}</div>
          ${c.photo_note ? `<p class="golf-pending-reason veh-photo-note"><span class="label">Photo:</span> ${esc(c.photo_note)}</p>` : ""}
          ${c.screen_reason ? `<p class="golf-avoid-reason"><span class="label">${c.ranked ? "Note" : "Not ranked"}:</span> ${esc(c.screen_reason)}</p>` : ""}
          <dl class="golf-specs">
            <dt>Location</dt><dd>${esc((c.location || "—") + dist)}</dd>
            <dt>Seller</dt><dd>${esc(c.seller_type || "—")}</dd>
            ${!isUnknown(c.title_status) ? `<dt>Title</dt><dd>${esc(c.title_status)}</dd>` : ""}
            ${!isUnknown(c.odometer_or_hours) ? `<dt>Miles / hours</dt><dd>${esc(c.odometer_or_hours)}</dd>` : ""}
            ${!isUnknown(c.condition_listed) ? `<dt>Condition</dt><dd>${esc(c.condition_listed)}</dd>` : ""}
            ${c.type ? `<dt>Flip type</dt><dd>${esc(String(c.type).replace(/_/g, " "))}</dd>` : ""}
          </dl>
          ${estimates(c)}
          ${c.rationale ? `<p class="golf-reason"><span class="label">Rationale:</span> ${esc(c.rationale)}</p>` : ""}
          ${seller}
          ${linked}
          ${flagsHtml(c.flags)}
          <div class="golf-foot"><span class="golf-hist">${c.first_seen ? `First seen ${esc(MartinData.formatDate(c.first_seen))}` : ""}${c.posted ? ` · posted ${esc(String(c.posted).slice(0, 10))}` : ""}</span>${link}</div>
        </div>
      </article>`;
  }

  function renderSection(data) {
    const v = data && data.vehicleFlips;
    if (!v || !Array.isArray(v.listings)) return "";
    const byId = new Map(v.listings.map((c) => [c.id, c]));
    const cr = v.criteria || {};
    const k = v.counts || {};
    const top = (v.top10 || []).map((id) => byId.get(id)).filter(Boolean);
    /* NEW only on the Top 10 cards (Maggie's top10 list), never in the category/other sections below. */
    const newBadge = (c) => (global.MartinNewBadge ? MartinNewBadge.badgeHtml(c, true) : "");
    const cats = (cr.categories || Object.keys(v.ranked_by_category || {}));
    const catBlocks = cats.map((cat) => {
      const ids = (v.ranked_by_category || {})[cat] || [];
      const cs = ids.map((id) => byId.get(id)).filter(Boolean);
      return `
        <details class="golf-other veh-cat"${cs.length ? " open" : ""}>
          <summary>${esc(catLabel(cat))} <span class="muted">(${cs.length} ranked)</span></summary>
          ${cs.length ? `<div class="golf-grid">${cs.map((c) => card(c)).join("")}</div>` : `<p class="muted">No ${esc(catLabel(cat))} listing ranked this run.</p>`}
        </details>`;
    }).join("");
    // removed_or_sold listings are not shown (2026-12-14: Maggie marked removed FB/CL listings must not show).
    const isRemoved = (c) => c.status === "removed_or_sold";
    const rest = v.listings.filter((c) => !c.ranked && !isRemoved(c));
    const removedCount = v.listings.filter(isRemoved).length;
    const groups = ["watch", "screened", "card_only"].map((st) => [st, rest.filter((c) => c.status === st)])
      .concat([["other", rest.filter((c) => !["watch", "screened", "card_only"].includes(c.status))]])
      .filter(([, xs]) => xs.length);
    const a = v.fee_and_roi_assumptions || {};
    const assumptions = ["all_values", "roi_formula", "net_profit_formula", "buy_side", "sell_side", "sales_tax", "resale_meaning", "licensing_caveat"]
      .filter((x) => a[x]).map((x) => `<li><strong>${esc(x.replace(/_/g, " "))}:</strong> ${esc(a[x])}</li>`).join("");
    const notes = (v.run_notes || []).concat(v.seasonal_notes || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const notChecked = (v.sources_not_checked || []).map((n) => `<li>${esc(n.source || "")}: ${esc(n.status || "")}</li>`).join("");
    const first = v.changes && v.changes.first_run;
    return `
      <section class="golf-section veh-section" aria-label="Vehicle flips">
        <div class="golf-head">
          <div>
            <h3>Vehicle Flips <span class="muted golf-sub">· buy-to-resell hunt · within ${esc(cr.radius_miles || "—")} mi of Las Vegas · ${esc(cr.resale_window_days || "—")}-day resale window · target ROI ${esc(cr.target_roi_pct || "—")}%</span></h3>
            <div class="strip-meta">
              <span>Latest run <strong>${esc(MartinData.formatTs(String(v.updated_at || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2")))}</strong></span>
              <span><strong>${Math.max(0, (k.shown || 0) - removedCount)}</strong> listings · ${k.ranked || 0} ranked · <strong>${k.meets_25pct || 0}</strong> meet${k.meets_25pct === 1 ? "s" : ""} the ${esc(cr.target_roi_pct || 25)}% ROI target${k.folded_duplicates ? ` · ${k.folded_duplicates} duplicates merged` : ""}</span>
            </div>
            <div class="chip-row">${cats.map((c) => `<span class="badge golf-cat">${esc(catLabel(c))} ${((v.ranked_by_category || {})[c] || []).length}</span>`).join(" ")}</div>
          </div>
        </div>
        <div class="golf-diff">${first ? `<strong>First vehicle-flip run.</strong> All ${k.tracked || 0} tracked ids are new; changes will show from the next run.` : ""} Separate from the paused EV/SUV car search. <strong>All flip values are Maggie's estimates</strong> (ROI = net profit ÷ purchase + recon + buy-side costs).</div>
        <h4 class="golf-h4">Top 10 <span class="muted">(ranked by Maggie's estimated ROI)</span></h4>
        <div class="golf-grid golf-grid-top">${top.map((c) => card(c, { top: true, newBadge: newBadge(c) })).join("")}</div>
        <h4 class="golf-h4">Category rankings</h4>
        ${catBlocks}
        ${groups.map(([st, xs]) => `
        <details class="golf-other">
          <summary>${esc(STATUS_LABEL[st] || "Other")} <span class="muted">(${xs.length})</span></summary>
          <div class="golf-grid">${xs.map((c) => card(c)).join("")}</div>
        </details>`).join("")}
        <details class="golf-other">
          <summary>Maggie's fee and ROI assumptions, run notes and sources not checked</summary>
          ${assumptions ? `<ul class="golf-notes">${assumptions}</ul>` : ""}
          ${notes ? `<ul class="golf-notes">${notes}</ul>` : ""}
          ${notChecked ? `<p class="muted"><strong>Not checked / blocked:</strong></p><ul class="golf-notes">${notChecked}</ul>` : ""}
        </details>
      </section>`;
  }
  global.MarketplaceVehicles = { renderSection };
})(window);
