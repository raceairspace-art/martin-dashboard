/* NEW badge for top-10 marketplace listings (Golf Gear and Marketplace Vehicles, dashboard + TV kiosk).
   "New" = the listing's first_seen date (Maggie's field, passed through by the ingest scripts) is today's
   calendar date in America/Los_Angeles. Worked out in the browser on every render, so the badge drops off by
   itself when the day changes, with no republish. A listing with no usable first_seen never gets a badge.
   Preview only: ?today=YYYY-MM-DD (before or inside the #hash) pretends today is that date. */
(function (global) {
  "use strict";
  const TZ = "America/Los_Angeles";
  function override() {
    const ok = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    let v = ok(new URLSearchParams(location.search).get("today"));
    if (!v && location.hash.includes("?")) v = ok(new URLSearchParams(location.hash.slice(location.hash.indexOf("?") + 1)).get("today"));
    return v;
  }
  const todayPT = () => override() || new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  /* Date-only values are used as written; timestamps with a zone are converted to the PT calendar day. */
  function dayPT(v) {
    if (v == null) return null;
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const m = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
    if (!m) return null;
    if (!m[2]) return m[1];
    const d = new Date(s.replace(" ", "T"));
    return isNaN(d) ? m[1] : d.toLocaleDateString("en-CA", { timeZone: TZ });
  }
  const isNewToday = (c) => { const d = dayPT(c && c.first_seen); return !!d && d === todayPT(); };
  /* cls: extra class, e.g. "kiosk" for the TV size. */
  function badgeHtml(c, inTop10, cls) {
    if (!inTop10 || !isNewToday(c)) return "";
    return '<span class="new-today-badge' + (cls ? " " + cls : "") + '" title="New today: first seen ' + dayPT(c.first_seen) + '">NEW</span>';
  }
  global.MartinNewBadge = { todayPT, dayPT, isNewToday, badgeHtml, preview: override };
})(window);
