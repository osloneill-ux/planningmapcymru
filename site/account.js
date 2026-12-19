// Planning Map Cymru: sign in and save applications.
// Loaded after the map's own script (index.html, with "defer"), and uses its globals: lang, T, byId,
// row, openApp, isSheet, setSheet, sheetAt, esc. Everything here is inside one block so it adds
// no globals of its own.
//
// What it adds:
// - a bookmark "Save" button on every list row and on the application card
// - a "Saved" view in the list, with a count (works in the phone bottom sheet too)
// - a sign-in dialog: "Continue with Google" or "Email me a code" (hidden if email is not set up)
// - an account panel: email, saved count, email updates (only when switched on), sign out, delete
// Signed out, a save is kept on this device (localStorage "pmc-saved") and the sign-in dialog opens.
// After signing in, those saves are added to the account and cleared from the device.
// Talks to worker/account.js: /api/account, /api/saved, /auth/email/start and /auth/email/verify.
(() => {
"use strict";
const S = {
 en: {
  signin: "Sign in", account: "Your account", acctShort: "Account",
  save: "Save", saved: "Saved", saveAria: (d) => "Save: " + d, unsaveAria: (d) => "Remove from saved: " + d,
  savedBtn: "Saved", savedBtnAria: (n) => "Saved applications (" + n + ")", savedN: (n) => n === 1 ? "1 saved application" : n + " saved applications", backAll: "All applications",
  dlgTitle: "Sign in", whyGeneral: "Sign in to save the applications you're following and see them on any device.",
  whySupport: "Sign in so we can recognise you as a supporter on any device.",
  supporter: "Supporter", manage: "Manage support", delSupport: "Your support ends too, and any monthly payment is stopped.",
  whySave: "Saved on this device for now. Sign in to keep your list on any device.",
  google: "Continue with Google", or: "or", emailLabel: "Email address", sendCode: "Email me a code",
  codeTitle: "Check your email", codeSent: "We've sent a 6-digit code to", codeLife: "It works for 10 minutes. Check your spam folder if it hasn't arrived.",
  codeLabel: "Sign-in code", verify: "Sign in", otherEmail: "Use a different email", resend: "Send a new code", resent: "We've sent a new code.",
  sending: "Sending…", checking: "Checking…",
  notReady: "Sign-in isn't set up yet. Your saved applications stay on this device.",
  privacy: "We keep your email address, your saved list and your settings. They are deleted 12 months after you last use the site.", privacyLink: "Privacy notice",
  err: {
   bad_email: "Enter a full email address, like name@example.com.", too_many: "Too many codes asked for. Please try again in an hour.",
   send_failed: "We couldn't send the email. Check the address and try again.", bad_code: "Enter the 6-digit code from the email.",
   wrong_code: "That code isn't right. Check it and try again.", expired: "That code has run out. Ask for a new one.",
   too_many_tries: "Too many tries. Ask for a new code.", failed: "Something went wrong. Please try again.",
   google_failed: "Google sign-in didn't work. Please try again.", full: "Your saved list is full (200). Remove some to save more.",
   offline: "We couldn't reach the site. Check your connection and try again.", signin: "Please sign in again.", support_failed: "We couldn't stop your monthly payment, so nothing has been deleted. Please try again.",
  },
  acctTitle: "Your account", signedAs: "Signed in as", via: { google: "Google", email: "an email code" }, viaTxt: "Signed in with",
  showSaved: "Show saved applications", alertsLabel: "Email me updates",
  alertsHelp: "One email a week, only when a saved application changes status or is about to close for comments. Every email has an unsubscribe link.",
  signout: "Sign out", del: "Delete my account and saved list",
  delConfirm: "This deletes your email address, your saved list and your settings straight away. It can't be undone.", delYes: "Yes, delete it", cancel: "Cancel",
  deleted: "Your account and saved list have been deleted.", close: "Close",
  savedEmpty: "Nothing saved yet. Press the bookmark on any application to keep it here.",
  localNote: "These are saved on this device only.", localSignin: "Sign in to keep them",
  gone: "No longer on the map", goneNote: "Older than 12 months, or no longer in the register.", remove: "Remove",
  changed: (was) => "Changed since you saved it (was " + was + ")",
  toastSaved: "Saved", toastRemoved: "Removed from saved", toastSignedIn: (e) => "Signed in as " + e, toastSignedOut: "Signed out",
 },
 cy: {
  signin: "Mewngofnodi", account: "Eich cyfrif", acctShort: "Cyfrif",
  save: "Cadw", saved: "Wedi'i gadw", saveAria: (d) => "Cadw: " + d, unsaveAria: (d) => "Tynnu o'r rhestr gadw: " + d,
  savedBtn: "Wedi'u cadw", savedBtnAria: (n) => "Ceisiadau wedi'u cadw (" + n + ")", savedN: (n) => n === 1 ? "1 cais wedi'i gadw" : n + " cais wedi'u cadw", backAll: "Pob cais",
  dlgTitle: "Mewngofnodi", whyGeneral: "Mewngofnodwch i gadw'r ceisiadau rydych yn eu dilyn a'u gweld ar unrhyw ddyfais.",
  whySupport: "Mewngofnodwch er mwyn i ni eich adnabod fel cefnogwr ar unrhyw ddyfais.",
  supporter: "Cefnogwr", manage: "Rheoli cefnogaeth", delSupport: "Bydd eich cefnogaeth yn dod i ben hefyd, a chaiff unrhyw daliad misol ei stopio.",
  whySave: "Wedi'i gadw ar y ddyfais hon am y tro. Mewngofnodwch i gadw eich rhestr ar unrhyw ddyfais.",
  google: "Parhau gyda Google", or: "neu", emailLabel: "Cyfeiriad e-bost", sendCode: "Anfon cod ataf drwy e-bost",
  codeTitle: "Edrychwch ar eich e-bost", codeSent: "Rydym wedi anfon cod 6 digid at", codeLife: "Mae'n gweithio am 10 munud. Edrychwch yn eich ffolder sbam os nad yw wedi cyrraedd.",
  codeLabel: "Cod mewngofnodi", verify: "Mewngofnodi", otherEmail: "Defnyddio cyfeiriad e-bost arall", resend: "Anfon cod newydd", resent: "Rydym wedi anfon cod newydd.",
  sending: "Yn anfon…", checking: "Yn gwirio…",
  notReady: "Nid yw mewngofnodi wedi'i osod eto. Mae eich ceisiadau wedi'u cadw yn aros ar y ddyfais hon.",
  privacy: "Rydym yn cadw eich cyfeiriad e-bost, eich rhestr a'ch gosodiadau. Cânt eu dileu 12 mis ar ôl i chi ddefnyddio'r wefan ddiwethaf.", privacyLink: "Hysbysiad preifatrwydd",
  err: {
   bad_email: "Rhowch gyfeiriad e-bost llawn, fel enw@example.com.", too_many: "Gofynnwyd am ormod o godau. Rhowch gynnig arall arni ymhen awr.",
   send_failed: "Nid oeddem yn gallu anfon yr e-bost. Gwiriwch y cyfeiriad a rhowch gynnig arall arni.", bad_code: "Rhowch y cod 6 digid o'r e-bost.",
   wrong_code: "Nid yw'r cod hwnnw'n gywir. Gwiriwch ef a rhowch gynnig arall arni.", expired: "Mae'r cod wedi dod i ben. Gofynnwch am un newydd.",
   too_many_tries: "Gormod o gynigion. Gofynnwch am god newydd.", failed: "Aeth rhywbeth o'i le. Rhowch gynnig arall arni.",
   google_failed: "Ni weithiodd mewngofnodi gyda Google. Rhowch gynnig arall arni.", full: "Mae eich rhestr yn llawn (200). Tynnwch rai er mwyn cadw rhagor.",
   offline: "Nid oeddem yn gallu cyrraedd y wefan. Gwiriwch eich cysylltiad a rhowch gynnig arall arni.", signin: "Mewngofnodwch eto.", support_failed: "Nid oeddem yn gallu stopio eich taliad misol, felly nid oes dim wedi'i ddileu. Rhowch gynnig arall arni.",
  },
  acctTitle: "Eich cyfrif", signedAs: "Wedi mewngofnodi fel", via: { google: "Google", email: "cod e-bost" }, viaTxt: "Wedi mewngofnodi gyda",
  showSaved: "Dangos ceisiadau wedi'u cadw", alertsLabel: "Anfon diweddariadau ataf drwy e-bost",
  alertsHelp: "Un e-bost yr wythnos, dim ond pan fydd cais wedi'i gadw yn newid statws neu ar fin cau am sylwadau. Mae dolen dad-danysgrifio ym mhob e-bost.",
  signout: "Allgofnodi", del: "Dileu fy nghyfrif a'm rhestr",
  delConfirm: "Bydd hyn yn dileu eich cyfeiriad e-bost, eich rhestr a'ch gosodiadau ar unwaith. Nid oes modd ei ddadwneud.", delYes: "Ie, dilëwch ef", cancel: "Canslo",
  deleted: "Mae eich cyfrif a'ch rhestr wedi'u dileu.", close: "Cau",
  savedEmpty: "Dim byd wedi'i gadw eto. Pwyswch y nod tudalen ar unrhyw gais i'w gadw yma.",
  localNote: "Mae'r rhain wedi'u cadw ar y ddyfais hon yn unig.", localSignin: "Mewngofnodwch i'w cadw",
  gone: "Nid yw ar y map mwyach", goneNote: "Yn hŷn na 12 mis, neu nid yw yn y gofrestr mwyach.", remove: "Tynnu",
  changed: (was) => "Wedi newid ers i chi ei gadw (roedd yn " + was + ")",
  toastSaved: "Wedi'i gadw", toastRemoved: "Wedi'i dynnu o'r rhestr", toastSignedIn: (e) => "Wedi mewngofnodi fel " + e, toastSignedOut: "Wedi allgofnodi",
 },
};
const s = () => S[lang];
const $ = (id) => document.getElementById(id);
const LOCAL = "pmc-saved";
const MAX = 200;
const store = {
 get() { try { return JSON.parse(localStorage.getItem(LOCAL) || "[]").filter((x) => x && Number.isSafeInteger(x.id)); } catch (_) { return []; } },
 set(v) { try { v.length ? localStorage.setItem(LOCAL, JSON.stringify(v.slice(0, MAX))) : localStorage.removeItem(LOCAL); } catch (_) {} },
};

let cfg = { google: false, email: false, alerts: false };
let me = null;           // the signed-in account, or null
let supporter = false;   // does this account support the map (worker/support.js)
let intent = null;       // where to go after signing in, when sign-in was asked for by support.js
let saved = [];          // [{id, state, close, added}] newest first
let view = false;        // the Saved view is showing
let reason = "general";  // why the sign-in dialog opened
let step = "choose";     // sign-in dialog: choose | code | account | confirm
let pendingEmail = "", dlgFrom = null, busy = false, err = "", note = "";

const BM = (on) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.4-6.5 4.4v-16a1 1 0 0 1 1-1z"/></svg>`;
const PERSON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/></svg>';
const GLOGO = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';

const isSaved = (id) => saved.some((x) => x.id === id);
const appOf = (id) => { const f = byId.get(id); return f ? f.properties : null; };

// ---- Server ----
async function api(path, body) {
 const o = body === undefined ? { credentials: "same-origin" } : { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
 let r;
 try { r = await fetch(path, o); } catch (_) { return { ok: false, status: 0, j: { error: "offline" } }; }
 let j = {};
 try { j = await r.json(); } catch (_) { j = { error: "failed" }; }
 return { ok: r.ok, status: r.status, j };
}
async function load() {
 const r = await api("/api/account");
 if (r.ok && r.j && typeof r.j.signedIn === "boolean") {
  cfg = { google: !!r.j.google, email: !!r.j.email, alerts: !!r.j.alerts };
  me = r.j.signedIn ? r.j.account : null;
  supporter = r.j.supporter === true;
 } else { cfg = { google: false, email: false, alerts: false }; me = null; }
 if (me) { saved = me.saved || []; await mergeLocal(); }
 else saved = store.get();
}
async function mergeLocal() {
 const local = store.get();
 if (!me || !local.length) return;
 const r = await api("/api/saved/merge", { items: local });
 if (r.ok) { saved = r.j.saved; me.saved = saved; store.set([]); }
}

// ---- Saving ----
async function toggle(id, from) {
 const p = appOf(id), on = !isSaved(id);
 const it = { id, state: p ? p.state : "Other", close: p && p.open ? p.close : "", added: new Date().toISOString().slice(0, 10) };
 const before = saved.slice();
 saved = on ? [it, ...saved] : saved.filter((x) => x.id !== id);
 if (on && saved.length > MAX) { saved = before; toast(s().err.full); return; }
 paint(); toast(on ? s().toastSaved : s().toastRemoved);
 if (!me) {
  store.set(saved);
  if (on && (cfg.google || cfg.email)) openDialog("save", from);
  return;
 }
 const r = await api("/api/saved", { id, on, state: it.state, close: it.close });
 if (r.ok) { saved = r.j.saved; me.saved = saved; paint(); return; }
 if (r.status === 401) { me = null; store.set(saved); openDialog("save", from); return; }
 saved = before; paint(); toast(s().err[r.j.error] || s().err.failed);
}

// ---- Save buttons: on each list row and on the card ----
function saveBtn(id, desc, cls) {
 const on = isSaved(id), t = s();
 return `<button type="button" class="${cls}" data-save="${id}" aria-pressed="${on}" aria-label="${esc(on ? t.unsaveAria(desc) : t.saveAria(desc))}" title="${esc(on ? t.saved : t.save)}">${BM(on)}${cls.includes("btn") ? `<span>${esc(on ? t.saved : t.save)}</span>` : ""}</button>`;
}
function decorate(ul) {
 for (const b of ul.querySelectorAll("li > .row")) {
  const li = b.parentElement;
  if (li.querySelector(".svb")) continue;
  const id = +b.dataset.id, p = appOf(id);
  li.classList.add("svli");
  li.insertAdjacentHTML("beforeend", saveBtn(id, p ? p.desc : "", "svb"));
 }
}
function decorateCard() {
 const acts = document.querySelector("#card .acts");
 if (!acts || acts.querySelector("[data-save]") || sel == null) return;
 const p = appOf(sel);
 acts.insertAdjacentHTML("beforeend", saveBtn(sel, p ? p.desc : "", "btn alt svcard"));
}
// Bring every save button, the count and the Saved view up to date.
function paint() {
 const t = s();
 for (const b of document.querySelectorAll("[data-save]")) {
  const id = +b.dataset.save, on = isSaved(id), p = appOf(id), d = p ? p.desc : "";
  b.setAttribute("aria-pressed", String(on));
  b.setAttribute("aria-label", on ? t.unsaveAria(d) : t.saveAria(d));
  b.title = on ? t.saved : t.save;
  const svg = b.querySelector("svg"); if (svg) svg.setAttribute("fill", on ? "currentColor" : "none");
  const span = b.querySelector("span"); if (span) span.textContent = on ? t.saved : t.save;
 }
 const n = saved.length, sb = $("svtoggle");
 sb.querySelector(".svlbl").textContent = view ? t.backAll : t.savedBtn;
 sb.querySelector(".svn").textContent = view || !n ? "" : n;
 sb.setAttribute("aria-pressed", String(view));
 sb.setAttribute("aria-label", view ? t.backAll : t.savedBtnAria(n));
 sb.querySelector(".svic").innerHTML = view ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 6l-6 6 6 6"/></svg>' : BM(n > 0);
 $("svhead").textContent = t.savedN(n);
 const ab = $("acctbtn");
 ab.querySelector(".long").textContent = me ? t.acctShort : t.signin;
 ab.setAttribute("aria-label", me ? t.account + " (" + me.email + ")" : t.signin);
 ab.title = me ? t.account : t.signin;
 ab.classList.toggle("in", !!me);
 if (view) drawSaved();
 if ($("acctdlg").open) drawDialog();
}

// ---- The Saved view: replaces the list (the count row and the sheet stay as they are) ----
function drawSaved() {
 const t = T[lang], a = s(), ul = $("svlist");
 const rows = saved.map((x) => {
  const f = byId.get(x.id);
  if (!f) return `<li class="svli gone"><div class="row"><span class="av" style="--ring:#5a656c"></span><span><span class="t">${esc(a.gone)}</span><span class="m">${esc(a.goneNote)}</span></span><span class="right"></span></div><button type="button" class="svb" data-save="${x.id}" aria-pressed="true" aria-label="${esc(a.remove)}" title="${esc(a.remove)}">${BM(true)}</button></li>`;
  return row(f);
 });
 ul.innerHTML = rows.join("");
 decorate(ul);
 // Say when a status has changed since it was saved (or since the last update email).
 for (const x of saved) {
  const f = byId.get(x.id), b = ul.querySelector(`.row[data-id="${x.id}"]`);
  if (f && b && x.state && x.state !== f.properties.state) b.querySelector(".m").insertAdjacentHTML("beforeend", `<span class="chg">${esc(a.changed(t[x.state] || x.state))}</span>`);
 }
 for (const b of ul.querySelectorAll(".row[data-id]")) b.setAttribute("aria-current", String(+b.dataset.id === sel));
 $("svempty").hidden = saved.length > 0;
 $("svempty").querySelector("p").textContent = a.savedEmpty;
 const local = !me && saved.length > 0 && (cfg.google || cfg.email);
 $("svlocal").hidden = !local;
 $("svlocal").querySelector("span").textContent = a.localNote;
 $("svlocal").querySelector("button").textContent = a.localSignin;
}
function setView(on, focus) {
 view = on;
 $("side").classList.toggle("svview", on);
 $("svwrap").hidden = !on;
 paint();
 if (on) { $("svlist").scrollTop = 0; if (isSheet() && sheetAt !== "full") setSheet("full"); }
 if (focus) $("svtoggle").focus();
}

// ---- Sign-in dialog and account panel (one dialog, four steps) ----
function nextPath() {
 if (intent) return intent;
 const q = new URLSearchParams(location.search);
 q.delete("signin"); q.set("lang", lang);
 if (view) q.set("saved", "1");
 return location.pathname + "?" + q;
}
function drawDialog() {
 const a = s(), d = $("acctdlg"), body = $("acctbody");
 const er = err ? `<p class="aerr" role="alert">${esc(err)}</p>` : "";
 const nt = note ? `<p class="anote" role="status">${esc(note)}</p>` : "";
 let h = "", title = a.dlgTitle;
 if (step === "choose") {
  h = `<p class="awhy">${esc(reason === "save" ? a.whySave : reason === "support" ? a.whySupport : a.whyGeneral)}</p>${er}`;
  if (!cfg.google && !cfg.email) h += `<p>${esc(a.notReady)}</p>`;
  if (cfg.google) h += `<a class="dbtn gbtn" id="agoogle" href="/auth/google/start?next=${encodeURIComponent(nextPath())}">${GLOGO}<span>${esc(a.google)}</span></a>`;
  if (cfg.google && cfg.email) h += `<p class="aor"><span>${esc(a.or)}</span></p>`;
  if (cfg.email) h += `<form id="aemailf" novalidate><label for="aemail">${esc(a.emailLabel)}</label><input id="aemail" type="email" autocomplete="email" inputmode="email" spellcheck="false" required value="${esc(pendingEmail)}"><button class="dbtn pri" type="submit"${busy ? " disabled" : ""}>${esc(busy ? a.sending : a.sendCode)}</button></form>`;
  h += `<p class="apriv">${esc(a.privacy)} <a href="privacy.html?lang=${lang}">${esc(a.privacyLink)}</a></p>`;
 } else if (step === "code") {
  title = a.codeTitle;
  h = `<p>${esc(a.codeSent)} <b>${esc(pendingEmail)}</b>. ${esc(a.codeLife)}</p>${er}${nt}
   <form id="acodef" novalidate><label for="acode">${esc(a.codeLabel)}</label><input id="acode" class="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="6" required><button class="dbtn pri" type="submit"${busy ? " disabled" : ""}>${esc(busy ? a.checking : a.verify)}</button></form>
   <p class="alinks"><button type="button" class="alink" id="aother">${esc(a.otherEmail)}</button><button type="button" class="alink" id="aresend">${esc(a.resend)}</button></p>`;
 } else if (step === "account" && me) {
  title = a.acctTitle;
  const via = (me.via || []).map((v) => a.via[v] || v).join(", ");
  h = `<p class="awho">${esc(a.signedAs)}<br><b>${esc(me.email)}</b>${via ? `<br><span class="muted">${esc(a.viaTxt)} ${esc(via)}</span>` : ""}</p>${er}${nt}
   ${supporter ? `<p class="asup"><b>${esc(a.supporter)}</b> <a href="/api/support/manage?next=${encodeURIComponent("/?lang=" + lang)}">${esc(a.manage)}</a></p>` : ""}
   <button type="button" class="arow" id="ashow">${BM(saved.length > 0)}<span>${esc(a.showSaved)}</span><b class="acount">${saved.length}</b></button>
   ${cfg.alerts ? `<label class="acheck"><input type="checkbox" id="aalerts"${me.alerts ? " checked" : ""}><span><b>${esc(a.alertsLabel)}</b><br><span class="muted">${esc(a.alertsHelp)}</span></span></label>` : ""}
   <div class="aacts"><button type="button" class="dbtn" id="asignout">${esc(a.signout)}</button></div>
   <p class="adel"><button type="button" class="alink danger" id="adelete">${esc(a.del)}</button></p>
   <p class="apriv">${esc(a.privacy)} <a href="privacy.html?lang=${lang}">${esc(a.privacyLink)}</a></p>`;
 } else if (step === "confirm") {
  title = a.del;
  h = `<p>${esc(a.delConfirm)}${supporter ? " " + esc(a.delSupport) : ""}</p>${er}<div class="aacts"><button type="button" class="dbtn danger" id="adelyes"${busy ? " disabled" : ""}>${esc(a.delYes)}</button><button type="button" class="dbtn" id="adelno">${esc(a.cancel)}</button></div>`;
 }
 $("accth").textContent = title;
 $("acctx").setAttribute("aria-label", a.close); $("acctx").title = a.close;
 body.innerHTML = h;
 d.setAttribute("aria-label", title);
 wire();
}
function focusFirst() {
 const f = $("acctbody").querySelector("#acode,#aemail:placeholder-shown,#aemail,#agoogle,#ashow,#adelno,button,a");
 if (f) f.focus();
}
function openDialog(why, from) {
 reason = why || "general"; err = ""; note = "";
 step = me ? "account" : "choose";
 dlgFrom = from || document.activeElement;
 drawDialog();
 const d = $("acctdlg");
 if (!d.open) { d.showModal(); if (!RM) d.animate([{ opacity: 0, transform: "translateY(16px) scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: EASE }); }
 focusFirst();
}
function go(st) { step = st; err = ""; note = ""; drawDialog(); focusFirst(); }
async function signedIn(account, to) {
 me = account; saved = me.saved || [];
 await mergeLocal();
 if (to) { location.href = to; return; }
 const r = await api("/api/account"); supporter = r.ok && r.j.supporter === true;
 window.Support?.refresh();
 paint();
 toast(s().toastSignedIn(me.email));
}
function wire() {
 const a = s(), on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
 on("agoogle", "click", () => { if (!intent) try { sessionStorage.setItem("pmc-signin", "1"); } catch (_) {} });
 on("aemailf", "submit", async (e) => {
  e.preventDefault(); if (busy) return;
  pendingEmail = $("aemail").value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(pendingEmail)) { err = a.err.bad_email; drawDialog(); $("aemail").focus(); return; }
  busy = true; err = ""; drawDialog();
  const r = await api("/auth/email/start", { email: pendingEmail, lang });
  busy = false;
  if (r.ok) go("code"); else { err = a.err[r.j.error] || a.err.failed; drawDialog(); $("aemail").focus(); }
 });
 on("acode", "input", (e) => { e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6); if (e.target.value.length === 6) $("acodef").requestSubmit(); });
 on("acodef", "submit", async (e) => {
  e.preventDefault(); if (busy) return;
  const code = $("acode").value.replace(/\D/g, "");
  if (code.length !== 6) { err = a.err.bad_code; drawDialog(); $("acode").focus(); return; }
  busy = true; err = ""; drawDialog();
  const r = await api("/auth/email/verify", { email: pendingEmail, code, lang });
  busy = false;
  if (r.ok) { const to = intent; $("acctdlg").close(); await signedIn(r.j.account, to); return; }
  err = a.err[r.j.error] || a.err.failed; drawDialog(); $("acode").focus();
 });
 on("aother", "click", () => go("choose"));
 on("aresend", "click", async () => {
  if (busy) return; busy = true;
  const r = await api("/auth/email/start", { email: pendingEmail, lang });
  busy = false; err = r.ok ? "" : a.err[r.j.error] || a.err.failed; note = r.ok ? a.resent : ""; drawDialog(); $("acode").focus();
 });
 on("ashow", "click", () => { $("acctdlg").close(); setView(true); if (!isSheet() && $("main").classList.contains("folded")) $("sidebtn").click(); const f = $("svlist").querySelector(".row") || $("svtoggle"); f.focus(); });
 on("aalerts", "change", async (e) => {
  const want = e.target.checked, r = await api("/api/account/alerts", { on: want, lang });
  if (r.ok) { me.alerts = r.j.alerts; } else { e.target.checked = !want; err = a.err[r.j.error] || a.err.failed; drawDialog(); }
 });
 on("asignout", "click", async () => {
  await api("/api/account/signout", {});
  me = null; supporter = false; saved = store.get(); window.Support?.refresh(); $("acctdlg").close(); paint(); toast(a.toastSignedOut);
 });
 on("adelete", "click", () => go("confirm"));
 on("adelno", "click", () => go("account"));
 on("adelyes", "click", async () => {
  if (busy) return; busy = true; drawDialog();
  const r = await api("/api/account/delete", {});
  busy = false;
  if (!r.ok) { err = a.err[r.j.error] || a.err.failed; drawDialog(); return; }
  me = null; supporter = false; saved = []; store.set([]); window.Support?.refresh(); $("acctdlg").close(); paint(); toast(a.deleted);
 });
}

// ---- A short message at the foot of the screen (also read out by screen readers) ----
let toastT = 0;
function toast(msg) {
 const el = $("svtoast"); el.textContent = msg; el.classList.add("on");
 clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), 2600);
}

// ---- Build the extra parts of the page ----
function build() {
 const top = document.querySelector(".top");
 top.querySelector("#lang").insertAdjacentHTML("beforebegin", `<button type="button" class="iconbtn" id="acctbtn" aria-haspopup="dialog">${PERSON}<span class="long"></span></button>`);
 $("count").insertAdjacentHTML("beforeend", `<span id="svhead"></span><button type="button" id="svtoggle" aria-controls="svwrap" aria-pressed="false"><span class="svic"></span><span class="svlbl"></span><span class="svn"></span></button>`);
 $("list").insertAdjacentHTML("afterend", `<div id="svwrap" hidden><div id="svlocal" class="svlocal" hidden><span></span><button type="button" class="alink"></button></div><ul id="svlist"></ul><div id="svempty" hidden><p></p></div></div>`);
 document.body.insertAdjacentHTML("beforeend", `<dialog id="acctdlg"><div class="h-head"><h2 id="accth"></h2><button type="button" class="iconbtn" id="acctx"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><div id="acctbody"></div></dialog><div id="svtoast" role="status" aria-live="polite"></div>`);
 $("acctbtn").onclick = () => openDialog("general", $("acctbtn"));
 $("svtoggle").onclick = () => setView(!view);
 $("acctx").onclick = () => $("acctdlg").close();
 const d = $("acctdlg");
 // Escape closes the dialog only, not the application card behind it.
 d.addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopPropagation(); });
 d.addEventListener("click", (e) => { if (e.target !== d) return; const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); });
 d.addEventListener("close", () => { busy = false; intent = null; if (dlgFrom && dlgFrom.isConnected && dlgFrom !== document.body) dlgFrom.focus(); });
 $("svlocal").querySelector("button").onclick = (e) => openDialog("save", e.currentTarget);
 // Save buttons anywhere (list, Saved view, card).
 document.addEventListener("click", (e) => { const b = e.target.closest("[data-save]"); if (b) { e.preventDefault(); toggle(+b.dataset.save, b); } });
 $("svlist").addEventListener("click", (e) => {
  const b = e.target.closest(".row[data-id]"); if (!b) return;
  if (isSheet()) setSheet("peek");
  openApp(+b.dataset.id, { from: b, keyboard: e.detail === 0 });
  for (const r of $("svlist").querySelectorAll(".row[data-id]")) r.setAttribute("aria-current", String(r === b));
 });
 // The map redraws its list and card often; add the save buttons each time.
 new MutationObserver(() => decorate($("list"))).observe($("list"), { childList: true });
 new MutationObserver(decorateCard).observe($("card"), { childList: true });
 // After the map's own language switch has run, redraw these parts too.
 $("lang").addEventListener("click", () => { paint(); if (me && me.alerts && cfg.alerts) api("/api/account/lang", { lang }); });
 decorate($("list")); decorateCard();
}

// ---- Start ----
build();
paint();
(async () => {
 const q = new URLSearchParams(location.search);
 let back = false;
 try { back = sessionStorage.getItem("pmc-signin") === "1"; sessionStorage.removeItem("pmc-signin"); } catch (_) {}
 await load();
 paint();
 if (q.get("saved") === "1") setView(true);
 if (q.get("support") === "signin") {
  // Sent here by support.js or worker/support.js: sign in, then carry on to paying or to a check.
  const next = q.get("next") || "/", plan = q.get("plan");
  for (const k of ["support", "next", "plan"]) q.delete(k);
  history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : ""));
  const to = plan ? "/api/support/start?" + new URLSearchParams({ plan, next }) : "/api/support/check?" + new URLSearchParams({ next });
  if (me) { location.href = to; return; }
  intent = to; openDialog("support");
 }
 if (q.get("signin") === "failed") {
  q.delete("signin"); history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : ""));
  openDialog("general"); err = s().err.google_failed; drawDialog();
 } else if (back && me) toast(s().toastSignedIn(me.email));
})();
})();
