/* Martin Dashboard shell — hash router + Home orchestration */
(function () {
  function parseRoute() {
    const raw = (location.hash || "#/").replace(/^#/, "") || "/";
    const path = raw.startsWith("/") ? raw : "/" + raw;
    const parts = path.split("/").filter(Boolean);
    return { path: "/" + parts.join("/"), parts };
  }

  function setActiveNav(routePath) {
    document.querySelectorAll(".app-header nav a").forEach((a) => {
      const r = a.getAttribute("data-route");
      const active =
        r === "/"
          ? routePath === "/" || routePath === ""
          : routePath === r || routePath.startsWith(r + "/");
      a.classList.toggle("active", active);
    });
  }

  function showView(id) {
    ["view-home", "view-marketplace", "view-marketplace-vehicles", "view-training", "view-calendar", "view-black-friday", "view-weather", "view-bitcoin", "view-photos"].forEach((vid) => {
      const el = document.getElementById(vid);
      if (el) el.classList.toggle("hidden", vid !== id);
    });
  }

  function renderBanner(banner) {
    const el = document.getElementById("global-banner");
    if (!el) return;
    if (!banner) {
      el.className = "banner hidden";
      el.innerHTML = "";
      return;
    }
    const { escapeHtml } = MartinData;
    el.className = `banner ${banner.severity || "medium"}`;
    const cta = banner.ctaHref
      ? `<a class="banner-cta" href="${escapeHtml(banner.ctaHref)}">${escapeHtml(banner.ctaLabel || "Open")}</a>`
      : "";
    el.innerHTML = `
      <div class="banner-body">
        <p class="banner-title">${escapeHtml(banner.title)}</p>
        <p class="banner-summary">${escapeHtml(banner.summary || "")}</p>
      </div>
      ${cta}`;
  }

  function renderFeed(feed) {
    const el = document.getElementById("feed-list");
    if (!el) return;
    const items = (feed && feed.items ? feed.items : [])
      .filter((i) => !i.dismissed)
      .slice()
      .sort((a, b) => {
        const ta = MartinData.parseTs(a.ts);
        const tb = MartinData.parseTs(b.ts);
        return (tb ? tb.getTime() : 0) - (ta ? ta.getTime() : 0);
      })
      .slice(0, 10);

    if (!items.length) {
      const paused = MartinData.isMarketplacePaused && MartinData.isMarketplacePaused();
      el.innerHTML = paused
        ? `<li class="empty-state">No recent activity.</li>`
        : `<li class="empty-state">No alerts yet. Marketplace ingest will populate this feed.</li>`;
      return;
    }

    const { escapeHtml, formatTs } = MartinData;
    el.innerHTML = items
      .map((item) => {
        const cta =
          item.cta && item.cta.route
            ? `<a href="${escapeHtml(item.cta.route)}">${escapeHtml(item.cta.label || "Open")}</a>`
            : "";
        return `
        <li class="feed-item">
          <span class="feed-sev ${escapeHtml(item.severity || "info")}" title="${escapeHtml(item.severity || "")}"></span>
          <div>
            <p class="feed-title">${escapeHtml(item.title)}</p>
            <p class="feed-summary">${escapeHtml(item.summary || "")} ${cta}</p>
          </div>
          <div class="feed-meta">${formatTs(item.ts)}</div>
        </li>`;
      })
      .join("");
  }

  function pickBanner(marketResult, trainResult) {
    const candidates = [marketResult && marketResult.banner, trainResult && trainResult.banner]
      .filter(Boolean)
      .sort((a, b) => (a.priority || 99) - (b.priority || 99));
    return candidates[0] || null;
  }

  function updateFreshness(data) {
    const el = document.getElementById("global-updated");
    if (!el) return;
    const best = MartinData.maxTs([
      data.watchlist && data.watchlist.updated_at,
      data.dailyHunt && data.dailyHunt.run_at,
      data.progress && data.progress.updated_at,
      data.feed && data.feed.updated_at,
      data.golfIrons && data.golfIrons.updated_at,
      data.golfCompanions && data.golfCompanions.updated_at,
    ]);
    el.textContent = best
      ? "Updated " + MartinData.formatTs(best.toISOString())
      : "Updated —";
  }

  let cache = null;

  function renderHome() {
    if (!cache) return;
    const market = MarketplaceHome.renderHomeStrip(cache);
    const train = TrainingHome.renderHomeStrip(cache);
    if (globalThis.CalendarHome) CalendarHome.renderHomeStrip(cache);
    if (globalThis.BlackFridayHome) BlackFridayHome.renderHomeStrip(cache);
    if (globalThis.WeatherHome) WeatherHome.renderHomeStrip(cache);
    renderBanner(pickBanner(market, train));
    renderFeed(cache.feed);
    updateFreshness(cache);
  }

  function renderRoute() {
    const route = parseRoute();
    const root = route.parts[0] || "";
    setActiveNav(root ? "/" + root : "/");
    if (!root) {
      showView("view-home");
      renderHome();
      return;
    }
    if (root === "marketplace") {
      showView("view-marketplace");
      if (cache && globalThis.MarketplaceModule) MarketplaceModule.render(cache, route);
      updateFreshness(cache || {});
      return;
    }
    if (root === "marketplace-vehicles") {
      showView("view-marketplace-vehicles");
      const body = document.getElementById("marketplace-vehicles-body");
      if (body && cache) {
        body.innerHTML = globalThis.MarketplaceVehicles
          ? MarketplaceVehicles.renderSection(cache) || `<p class="empty-state">Vehicle flip data not available.</p>`
          : "";
      }
      updateFreshness(cache || {});
      return;
    }
    if (root === "training") {
      showView("view-training");
      if (cache && globalThis.TrainingModule) TrainingModule.render(cache, route);
      updateFreshness(cache || {});
      return;
    }
    if (root === "calendar") {
      showView("view-calendar");
      if (cache && globalThis.CalendarModule) CalendarModule.render(cache, route);
      updateFreshness(cache || {});
      return;
    }
    if (root === "black-friday") {
      showView("view-black-friday");
      if (cache && globalThis.BlackFridayModule) BlackFridayModule.render(cache, route);
      updateFreshness(cache || {});
      return;
    }
    if (root === "weather") {
      showView("view-weather");
      if (cache && globalThis.WeatherModule) WeatherModule.render(cache, route);
      updateFreshness(cache || {});
      return;
    }
    if (root === "bitcoin") {
      showView("view-bitcoin");
      if (globalThis.BitcoinModule) BitcoinModule.render(document.getElementById("bitcoin-module-body"));
      return;
    }
    if (root === "photos" || root === "photos-channels" || root === "photos-topics") {
      showView("view-photos");
      if (globalThis.ChannelsModule) ChannelsModule.render(document.getElementById("channels-module-body"));
      if (globalThis.PhotosModule) PhotosModule.render(document.getElementById("photos-module-body"));
      return;
    }
    showView("view-home");
    renderHome();
  }

  let bitcoinEarly = false;
  async function boot() {
    // Bitcoin tab needs no baked data: render it right away instead of waiting for loadAll().
    if (["bitcoin", "photos", "photos-channels", "photos-topics"].indexOf(parseRoute().parts[0] || "") >= 0) {
      bitcoinEarly = true;
      renderRoute();
    }
    try {
      cache = await MartinData.loadAll();
    } catch (err) {
      console.error(err);
      const m = document.getElementById("marketplace-strip-body");
      const t = document.getElementById("training-strip-body");
      if (m) {
        m.innerHTML = `<p class="empty-state">Failed to load data: ${MartinData.escapeHtml(err.message)}. Serve from <code>dist/</code> via http.server.</p>`;
      }
      if (t) t.innerHTML = `<p class="empty-state">Data load failed.</p>`;
      return;
    }
    if (bitcoinEarly && ["bitcoin", "photos", "photos-channels", "photos-topics"].indexOf(parseRoute().parts[0] || "") >= 0) { updateFreshness(cache); return; }
    renderRoute();
  }

  window.addEventListener("hashchange", renderRoute);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
