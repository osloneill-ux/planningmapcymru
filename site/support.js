// Planning Map Cymru: thanking keen users and asking for support.
// Used by the map (index.html) and the application pages (worker/pages.js).
//
// - After 15 different applications, a notice thanks the person and offers ways to support the map.
// - After 30, the link to the council's site asks for support, for applications beyond the first 30.
//   Everything else stays free.
// The applications viewed are remembered only in this browser (localStorage "pmc-viewed") and are
// never sent anywhere. If the browser blocks storage, or it isn't certain that someone is not a
// supporter, nothing is asked for.
(() => {
"use strict";
const OFFER_AT = 15, WALL_AT = 30, SNOOZE_DAYS = 30;

function counter(storage, now = Date.now) {
  const get = (k) => { try { return storage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { storage.setItem(k, v); } catch { /* blocked: never ask */ } };
  const seen = () => {
    try { const a = JSON.parse(get("pmc-viewed")); return Array.isArray(a) ? a.filter((x) => typeof x === "string") : []; }
    catch { return []; }
  };
  return {
    view(key) { const a = seen(); if (key && a.length < WALL_AT && !a.includes(key)) set("pmc-viewed", JSON.stringify([...a, key])); },
    count: () => seen().length,
    offerDue() { const n = seen().length; return n >= OFFER_AT && n < WALL_AT && now() >= (Number(get("pmc-snooze")) || 0); },
    snooze() { set("pmc-snooze", String(now() + SNOOZE_DAYS * 864e5)); },
    needsSupport(key) { const a = seen(); return a.length >= WALL_AT && !a.includes(key); },
  };
}

globalThis.Support = { counter };
})();
