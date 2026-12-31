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


// ---- The notices ----
const S = {
 en: {
  offerT: "You're one of our great users!", offer: (n) => `You've explored ${n} applications. Could you help keep Planning Map Cymru going?`,
  wallT: "You've explored 30 applications!", wall: "You're one of our keenest users. Become a supporter to open this one on the council's site and help keep Planning Map Cymru running.",
  free: "The council's own website is free to use: you can look up an application there with its reference number.",
  month: "£6 a month", year: "£50 for the year", note: "The monthly payment renews until you cancel. The yearly payment is taken once.",
  later: "Maybe later", back: "Go back", already: "Already a supporter?", close: "Close", other: "Use a different email",
  thanksT: "Thank you!", thanks: "You're helping keep Planning Map Cymru running.",
  alreadyT: "You're already a supporter", alreadyM: "Thank you!",
  pendingT: "Thank you", pending: "We're waiting for your payment to be confirmed. This usually takes a few minutes. You won't need to pay again.",
  notfoundT: "We couldn't find your support", notfound: (e) => `No active support found for ${e}.`,
  failedT: "Something went wrong", failed: "The payment page didn't open. Please try again.",
 },
 cy: {
  offerT: "Rydych chi'n un o'n defnyddwyr gwych!", offer: (n) => `Rydych wedi edrych ar ${n} cais. Allwch chi helpu i gadw Map Cynllunio Cymru i fynd?`,
  wallT: "Rydych wedi edrych ar 30 cais!", wall: "Rydych chi'n un o'n defnyddwyr mwyaf brwd. Dewch yn gefnogwr i agor y cais hwn ar wefan y cyngor a helpu i gadw Map Cynllunio Cymru i fynd.",
  free: "Mae gwefan y cyngor ei hun am ddim i'w defnyddio: gallwch chwilio am gais yno gyda'i gyfeirnod.",
  month: "£6 y mis", year: "£50 am y flwyddyn", note: "Mae'r taliad misol yn adnewyddu nes i chi ganslo. Cymerir y taliad blynyddol unwaith.",
  later: "Efallai wedyn", back: "Yn ôl", already: "Eisoes yn gefnogwr?", close: "Cau", other: "Defnyddio cyfeiriad e-bost arall",
  thanksT: "Diolch!", thanks: "Rydych chi'n helpu i gadw Map Cynllunio Cymru i fynd.",
  alreadyT: "Rydych eisoes yn gefnogwr", alreadyM: "Diolch!",
  pendingT: "Diolch", pending: "Rydym yn aros i'ch taliad gael ei gadarnhau. Mae hyn fel arfer yn cymryd ychydig funudau. Ni fydd angen i chi dalu eto.",
  notfoundT: "Nid oeddem yn gallu dod o hyd i'ch cefnogaeth", notfound: (e) => `Heb ganfod cefnogaeth weithredol ar gyfer ${e}.`,
  failedT: "Aeth rhywbeth o'i le", failed: "Ni agorodd y dudalen dalu. Rhowch gynnig arall arni.",
 },
};
const storage = () => { try { return globalThis.localStorage; } catch { return null; } };
const count = counter(storage());
let status = null;   // what /api/account said, or null while that isn't known

const lang = () => (document.documentElement.lang === "cy" ? "cy" : "en");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const asks = () => !!status && status.payments === true && (status.signedIn === false || status.supporter === false);

async function load() {
  try {
    const r = await fetch("/api/account", { credentials: "same-origin" });
    status = r.ok ? await r.json() : null;
  } catch { status = null; }
}

// Where to come back to: the same page, or on the map the same application.
function here(key) {
  if (document.getElementById("map")) return "/?" + new URLSearchParams({ ...(key ? { app: key } : {}), lang: lang() });
  return location.pathname;
}

function noticeHtml(kind, key) {
  const t = S[lang()], next = encodeURIComponent(here(key)), ask = kind === "offer" || kind === "wall";
  const email = status && status.account ? status.account.email : "";
  const text = { offer: t.offer(count.count()), wall: t.wall, thanks: t.thanks, already: t.alreadyM, pending: t.pending, notfound: t.notfound(email), failed: t.failed }[kind];
  return `<h2 id="support-h" tabindex="-1">${esc(t[kind + "T"])}</h2><p>${esc(text)}</p>${kind === "wall" ? `<p>${esc(t.free)}</p>` : ""}` + (ask
    ? `<div class="support-acts"><a class="btn" href="/api/support/start?plan=month&amp;next=${next}">${esc(t.month)}</a><a class="btn" href="/api/support/start?plan=year&amp;next=${next}">${esc(t.year)}</a></div>
<p class="support-note">${esc(t.note)}</p>
<p class="support-links"><button type="button" data-support="${kind === "offer" ? "later" : "close"}">${esc(kind === "offer" ? t.later : t.back)}</button><button type="button" data-support="already">${esc(t.already)}</button></p>`
    : `<p class="support-links"><button type="button" data-support="close">${esc(t.close)}</button>${kind === "notfound" ? `<button type="button" data-support="other">${esc(t.other)}</button>` : ""}</p>`);
}

function wire(box, kind, key, close) {
  const signin = () => { location.href = "/?" + new URLSearchParams({ support: "signin", next: here(key), lang: lang() }); };
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-support]"), what = b && b.dataset.support;
    if (what === "later" || what === "close") close();
    else if (what === "already") { if (status && status.signedIn) show("notfound", key); else signin(); }
    else if (what === "other") {
      try { await fetch("/api/account/signout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); } catch { /* the sign-in page still opens */ }
      signin();
    }
  });
}

function show(kind, key) {
  const old = document.getElementById("support"); if (old) old.remove();
  const d = document.createElement("dialog"), from = document.activeElement;
  d.id = "support"; d.setAttribute("aria-labelledby", "support-h");
  d.innerHTML = `<div class="notice-card">${noticeHtml(kind, key)}</div>`;
  document.body.append(d);
  // Escape closes the notice only, not the application card behind it.
  d.addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopPropagation(); });
  d.addEventListener("close", () => {
    if (!d.isConnected) return;   // replaced by another notice
    if (kind === "offer") count.snooze();
    d.remove(); if (from && from.isConnected) from.focus();
  });
  wire(d, kind, key, () => d.close());
  d.showModal();
  d.querySelector("h2").focus();
}

// On reading pages the offer sits below the application, so it never interrupts.
function inlineOffer(article) {
  const a = document.createElement("aside");
  a.className = "notice-card support-inline"; a.setAttribute("aria-labelledby", "support-h");
  a.innerHTML = noticeHtml("offer", article.dataset.app);
  wire(a, "offer", article.dataset.app, () => { count.snooze(); a.remove(); });
  article.after(a);
}

// The link to the council's site. It stays an ordinary link unless support is needed for this application.
function councilClick(e) {
  const a = e.target.closest && e.target.closest("[data-council-link]");
  if (!a || e.button > 1) return;
  const key = a.dataset.councilLink;
  if (!count.needsSupport(key)) { viewed(key); return; }
  if (!asks()) return;
  e.preventDefault();
  show("wall", key);
}

function viewed(key) {
  count.view(key);
  if (!status && count.count() >= OFFER_AT) load();
}
function offer() { if (asks() && count.offerDue()) show("offer"); }

async function start() {
  document.addEventListener("click", councilClick);
  document.addEventListener("auxclick", councilClick);
  // Someone may have paid or signed in in another tab.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && asks()) load(); });
  const article = document.querySelector("[data-app]");
  if (article) count.view(article.dataset.app);
  const q = new URLSearchParams(location.search), said = q.get("support");
  if (said && said !== "signin") {
    q.delete("support");
    history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
  }
  if (said || count.count() >= OFFER_AT) await load();
  const key = article ? article.dataset.app : q.get("app");
  if (said === "check") { if (status && status.signedIn && "supporter" in status) show(status.supporter ? "already" : "notfound", key); }
  else if (["thanks", "already", "pending", "failed"].includes(said)) show(said, key);
  else if (article && asks() && count.offerDue()) inlineOffer(article);
}

// After someone signs in or out on the map.
function refresh() { if (status) load(); }

globalThis.Support = { counter, viewed, offer, show, refresh };
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
}
})();
