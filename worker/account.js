// Accounts for the map: sign in with Google (worker/auth.js) or with a six-digit code sent by email,
// then save the planning applications you are following. Ported from the Planning Help engine's
// account.js (same code rules, same email look), adapted to this Worker's signed session cookie, so
// signing in on the map also signs you in to the letter writer, and the other way round.
//
// Routes (all JSON unless noted):
//   GET  /api/account                 what sign-in options exist, and who is signed in, with their saved list
//   POST /auth/email/start            { email, lang }   emails a sign-in code
//   POST /auth/email/verify           { email, code }   checks the code and signs in (sets the session cookie)
//   POST /api/saved                   { id, on, state, close }   save or unsave one application
//   POST /api/saved/merge             { items: [{ id, state, close }] }   saves kept on the device before sign-in
//   POST /api/account/alerts          { on }  email updates on or off (only offered when ALERTS is "true")
//   POST /api/account/lang            { lang } language for emails
//   POST /api/account/signout
//   POST /api/account/delete          stops any monthly support, deletes the person's records and saved list, and signs out
//   GET/POST /api/alerts/off?u=&t=    unsubscribe link in every update email (HTML page)
//
// Kept in KV (USAGE), key "user:<id>" (see auth.js): email, first and last use, sign-in methods,
// letters drafted, saved application ids with the status and closing date last seen, the email-updates
// choice and its language. Expires 12 months after last use. Sign-in codes ("code:<id>") are stored
// only as a hash and expire after 10 minutes; rate-limit counters expire after an hour.
//
// Settings: RESEND_API_KEY (secret, from resend.com) and EMAIL_FROM (var). Without both, the
// "Email me a code" option is hidden and only Google is offered. ALERTS (var) "true" turns on the
// email-updates option and the scheduled run. Codes are never logged.

import { currentUser, sign, touchUser, readUser, putUser, accountId, normEmail, setCookie, SESSION_COOKIE, SESSION_DAYS, configured as googleReady } from "./auth.js";
import { supportStatus, endSupport } from "./support.js";

const CODE_TTL = 600;          // a code works for 10 minutes
const CODE_TRIES = 5;          // wrong guesses allowed per code
const CODES_PER_EMAIL = 5;     // codes per email address per hour
const CODES_PER_IP = 20;       // codes per internet address per hour
const MAX_SAVED = 200;
const STATES = ["Undecided", "Permitted", "Rejected", "Withdrawn", "Other"];
const SITE = (env) => (env.SITE_URL || "https://map.planninghelp.cymru").replace(/\/+$/, "");

const enc = new TextEncoder();
const json = (body, status = 200, cookies = []) => {
  const h = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers: h });
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const cleanEmail = (e) => { e = normEmail(e); return e.length <= 254 && /^[^\s@<>"(),;:]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.[a-z]{2,24}$/.test(e) ? e : ""; };
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
async function hmacHex(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// A six-digit code with no bias towards any number.
function newCode() {
  const b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= 4294000000);
  return String(b[0] % 1000000).padStart(6, "0");
}
const codeHash = (env, id, code) => hmacHex(env.SESSION_SECRET, "code:" + id + ":" + code);
export const unsubToken = (env, id) => hmacHex(env.SESSION_SECRET, "unsubscribe:" + id).then((h) => h.slice(0, 32));

export const emailReady = (env) => !!(env.RESEND_API_KEY && env.EMAIL_FROM && env.SESSION_SECRET && env.USAGE);
export const alertsOn = (env) => String(env.ALERTS || "").toLowerCase() === "true";

// CSRF protection: a POST must come from a page on this same site. Browsers always send Origin
// on a cross-site POST, so a missing or different Origin from another site is refused.
export function sameOrigin(request) {
  const want = new URL(request.url).origin;
  const o = request.headers.get("origin");
  if (o) return o === want;
  return request.headers.get("sec-fetch-site") === "same-origin";
}

async function limit(env, key, max, ttl) {
  const n = Number(await env.USAGE.get(key)) || 0;
  if (n >= max) return false;
  await env.USAGE.put(key, String(n + 1), { expirationTtl: ttl });
  return true;
}

// ---- Email: the Planning Help look, branded Planning Map Cymru, in both languages ----
// blocks: [{ lang, lines: [..], items: [{ title, lines: [..], url }], button: { label, url } }]
// The person's own language comes first, the other below it.
const FOOT = {
  en: "Planning Map Cymru is a free, independent map. It is not part of any council, National Park Authority or the Welsh Government. Always check dates with the council.",
  cy: "Map annibynnol am ddim yw Map Cynllunio Cymru. Nid yw'n rhan o unrhyw gyngor, Awdurdod Parc Cenedlaethol na Llywodraeth Cymru. Gwiriwch ddyddiadau gyda'r cyngor bob amser.",
};
export function renderEmail(blocks, { unsubscribe } = {}) {
  const P = (t, style = "") => `<p style="margin:0 0 12px;${style}">${esc(t)}</p>`;
  const html = blocks.map((b, i) => {
    const items = (b.items || []).map((it) =>
      `<div style="border-left:4px solid #ffd43b;padding:2px 0 2px 12px;margin:0 0 14px">` +
      `<p style="margin:0 0 4px;font-weight:700">${it.url ? `<a href="${esc(it.url)}" style="color:#22303a">${esc(it.title)}</a>` : esc(it.title)}</p>` +
      it.lines.map((l) => `<p style="margin:0;font-size:14px;color:#4b5a64">${esc(l)}</p>`).join("") + `</div>`).join("");
    const button = b.button ? `<p style="margin:18px 0 12px"><a href="${esc(b.button.url)}" style="display:inline-block;background:#31594f;color:#ffffff;font-weight:700;text-decoration:none;padding:12px 20px">${esc(b.button.label)}</a></p>` : "";
    const code = b.code ? `<p style="margin:6px 0 16px;font-size:32px;font-weight:700;letter-spacing:6px;color:#22303a;background:#ffd43b;display:inline-block;padding:8px 16px">${esc(b.code)}</p>` : "";
    return `<div lang="${b.lang}"${i ? ' style="border-top:1px solid #b1b4b6;margin-top:22px;padding-top:18px"' : ""}>` +
      P(b.lines[0]) + code + b.lines.slice(1).map((l) => P(l)).join("") + items + button + `</div>`;
  }).join("");
  const langs = blocks.map((b) => b.lang);
  const unsub = unsubscribe ? langs.map((l) => `<a href="${esc(unsubscribe)}" style="color:#505a5f">${l === "cy" ? "Dad-danysgrifio o'r negeseuon hyn" : "Unsubscribe from these emails"}</a>`).join(" · ") : "";
  const full = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#0b0c0c;max-width:560px">' +
    '<p style="font-size:20px;font-weight:700;color:#31594f;border-bottom:4px solid #31594f;padding-bottom:8px;margin:0 0 18px">' +
    (langs[0] === "cy" ? "Map Cynllunio Cymru · Planning Map Cymru" : "Planning Map Cymru · Map Cynllunio Cymru") + "</p>" +
    html +
    `<div style="font-size:13px;color:#505a5f;border-top:1px solid #b1b4b6;margin-top:22px;padding-top:10px">` +
    langs.map((l) => `<p style="margin:0 0 6px" lang="${l}">${esc(FOOT[l])}</p>`).join("") + (unsub ? `<p style="margin:8px 0 0">${unsub}</p>` : "") + "</div></div>";
  const text = blocks.map((b) => [b.lines[0], b.code || "", ...b.lines.slice(1),
    ...(b.items || []).map((it) => [it.title, ...it.lines, it.url || ""].filter(Boolean).join("\n")),
    b.button ? b.button.label + ": " + b.button.url : ""].filter(Boolean).join("\n\n")).join("\n\n----\n\n") +
    "\n\n" + langs.map((l) => FOOT[l]).join("\n") + (unsubscribe ? "\n\n" + (langs[0] === "cy" ? "Dad-danysgrifio / Unsubscribe: " : "Unsubscribe / Dad-danysgrifio: ") + unsubscribe : "");
  return { html: full, text };
}

export async function sendEmail(env, to, subject, blocks, { unsubscribe } = {}) {
  if (!emailReady(env)) return false;
  const { html, text } = renderEmail(blocks, { unsubscribe });
  const body = { from: env.EMAIL_FROM, to: [to], subject, html, text };
  if (unsubscribe) body.headers = { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  try {
    // EMAIL_API_URL is only for local testing against a fake mail server; leave it unset in Cloudflare.
    const r = await fetch(env.EMAIL_API_URL || "https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const CODE_MAIL = {
  en: (code) => ({ lang: "en", code, lines: ["Your sign-in code for Planning Map Cymru is:", "It works for 10 minutes and only once. If you did not ask for it, you can ignore this email."] }),
  cy: (code) => ({ lang: "cy", code, lines: ["Eich cod mewngofnodi ar gyfer Map Cynllunio Cymru yw:", "Mae'n gweithio am 10 munud ac unwaith yn unig. Os na wnaethoch ofyn amdano, anwybyddwch yr e-bost hwn."] }),
};

// ---- Saved list ----
const cleanId = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 && n < 1e12 ? n : null; };
const cleanState = (s) => (STATES.includes(s) ? s : "Other");
const cleanDate = (d) => (typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) ? d : "");
const item = (x, now) => ({ id: cleanId(x && x.id), s: cleanState(x && x.state), c: cleanDate(x && x.close), t: now });
const publicSaved = (rec) => (rec.saved || []).map((x) => ({ id: x.id, state: x.s, close: x.c, added: x.t }));

function accountView(rec, user, env) {
  return {
    email: rec ? rec.email : user.email,
    via: (rec && rec.via) || [],
    saved: rec ? publicSaved(rec) : [],
    alerts: !!(rec && rec.alerts),
    lang: (rec && rec.lang) || "en",
    since: rec ? rec.first_used : null,
    max: MAX_SAVED,
  };
}

async function signedInRecord(request, env) {
  const user = await currentUser(request, env);
  if (!user) return {};
  const id = await accountId(user.email);
  return { user, id, rec: await readUser(env, id) };
}

// ---- Unsubscribe page (from the link in every update email) ----
function page(title, bodyHtml, status = 200) {
  return new Response(`<!doctype html><html lang="cy"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"></head><body><main class="page" id="main">${bodyHtml}<p><a href="/">Map Cynllunio Cymru · Planning Map Cymru</a></p></main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
async function unsubscribe(request, env, url) {
  const id = String(url.searchParams.get("u") || ""), t = String(url.searchParams.get("t") || "");
  const ok = env.SESSION_SECRET && /^a[0-9a-f]{32}$/.test(id) && t.length === 32 && same(t, await unsubToken(env, id));
  if (!ok) return page("Link not valid", `<h1 lang="cy">Nid yw'r ddolen hon yn gweithio</h1><p lang="cy">Mewngofnodwch ar y map i newid eich dewisiadau e-bost.</p><h1 lang="en">This link does not work</h1><p lang="en">Sign in on the map to change your email choices.</p>`, 400);
  if (request.method === "POST") {
    const rec = await readUser(env, id);
    if (rec && rec.alerts) { rec.alerts = false; await putUser(env, id, rec); }
    return page("Unsubscribed", `<h1 lang="cy">Wedi dad-danysgrifio</h1><p lang="cy">Ni fyddwn yn anfon diweddariadau atoch mwyach. Mae eich rhestr wedi'i chadw yn dal ar gael ar y map.</p><h1 lang="en">You are unsubscribed</h1><p lang="en">We will not send you any more updates. Your saved list is still on the map.</p>`);
  }
  // A link opened in a mail app must not unsubscribe by itself (mail scanners open links), so ask first.
  const action = esc("/api/alerts/off?" + new URLSearchParams({ u: id, t }));
  return page("Unsubscribe", `<h1 lang="cy">Dad-danysgrifio o ddiweddariadau</h1><p lang="cy">Stopio'r negeseuon e-bost am eich ceisiadau cynllunio sydd wedi'u cadw.</p><h1 lang="en">Unsubscribe from updates</h1><p lang="en">Stop the emails about your saved planning applications.</p><form method="post" action="${action}"><button class="btn" type="submit">Dad-danysgrifio · Unsubscribe</button></form>`);
}

// Returns a Response for the routes it owns, or null for everything else.
export async function handleAccount(request, env, url = new URL(request.url), fetchImpl = fetch) {
  const path = url.pathname, method = request.method;
  const mine = path === "/api/account" || path.startsWith("/api/account/") || path === "/api/saved" || path.startsWith("/api/saved/") || path.startsWith("/auth/email/") || path === "/api/alerts/off";
  if (!mine) return null;
  if (path === "/api/alerts/off") {
    if (method !== "GET" && method !== "POST") return json({ error: "method" }, 405);
    return unsubscribe(request, env, url);
  }

  if (path === "/api/account" && method === "GET") {
    const { user, id, rec } = await signedInRecord(request, env);
    const base = { google: googleReady(env), email: emailReady(env), alerts: alertsOn(env), ...(await supportStatus(request, env, id)) };
    // Always 200, so a signed-out visit does not show as an error.
    return json(user ? { ...base, signedIn: true, account: accountView(rec, user, env) } : { ...base, signedIn: false });
  }

  if (method !== "POST") return json({ error: "method" }, 405);
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  if (!(request.headers.get("content-type") || "").includes("application/json")) return json({ error: "bad_request" }, 400);
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad_request" }, 400); }
  if (!body || typeof body !== "object") return json({ error: "bad_request" }, 400);
  if (!env.USAGE) return json({ error: "not_ready" }, 503);

  if (path === "/auth/email/start") {
    if (!emailReady(env)) return json({ error: "not_ready" }, 503);
    const email = cleanEmail(body.email);
    if (!email) return json({ error: "bad_email" }, 400);
    const lang = body.lang === "cy" ? "cy" : "en";
    const id = await accountId(email);
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    if (!(await limit(env, "rl:code:" + id, CODES_PER_EMAIL, 3600)) || !(await limit(env, "rl:codeip:" + ip, CODES_PER_IP, 3600))) {
      return json({ error: "too_many" }, 429);
    }
    const code = newCode();
    await env.USAGE.put("code:" + id, JSON.stringify({ hash: await codeHash(env, id, code), tries: 0 }), { expirationTtl: CODE_TTL });
    const blocks = lang === "cy" ? [CODE_MAIL.cy(code), CODE_MAIL.en(code)] : [CODE_MAIL.en(code), CODE_MAIL.cy(code)];
    const subject = lang === "cy" ? `${code} yw eich cod mewngofnodi / is your sign-in code` : `${code} is your sign-in code / yw eich cod mewngofnodi`;
    const ok = await sendEmail(env, email, subject, blocks);
    if (!ok) { await env.USAGE.delete("code:" + id); return json({ error: "send_failed" }, 502); }
    return json({ sent: true });
  }

  if (path === "/auth/email/verify") {
    if (!emailReady(env)) return json({ error: "not_ready" }, 503);
    const email = cleanEmail(body.email), code = String(body.code || "").replace(/\D/g, "");
    if (!email || code.length !== 6) return json({ error: "bad_code" }, 400);
    const id = await accountId(email);
    let rec = null;
    try { rec = JSON.parse((await env.USAGE.get("code:" + id)) || "null"); } catch {}
    if (!rec) return json({ error: "expired" }, 400);
    if (rec.tries >= CODE_TRIES) { await env.USAGE.delete("code:" + id); return json({ error: "too_many_tries" }, 429); }
    if (!same(rec.hash, await codeHash(env, id, code))) {
      rec.tries++;
      if (rec.tries >= CODE_TRIES) await env.USAGE.delete("code:" + id);
      else await env.USAGE.put("code:" + id, JSON.stringify(rec), { expirationTtl: CODE_TTL });
      return json({ error: rec.tries >= CODE_TRIES ? "too_many_tries" : "wrong_code" }, 400);
    }
    await env.USAGE.delete("code:" + id); // single use
    const now = Math.floor(Date.now() / 1000);
    const user = { sub: id, email, via: "email", exp: now + SESSION_DAYS * 86400 };
    const urec = await touchUser(env, user);
    if (body.lang === "cy" || body.lang === "en") { urec.lang = body.lang; await putUser(env, id, urec); }
    const session = await sign(user, env.SESSION_SECRET);
    return json({ signedIn: true, account: accountView(urec, user, env) }, 200, [setCookie(SESSION_COOKIE, session, SESSION_DAYS * 86400)]);
  }

  // Everything below needs someone signed in.
  const { user, id } = await signedInRecord(request, env);
  if (!user) return json({ error: "signin" }, 401);

  if (path === "/api/account/signout") return json({ signedOut: true }, 200, [setCookie(SESSION_COOKIE, "", 0)]);

  if (path === "/api/account/delete") {
    // Stop any monthly support first: if that fails, keep the account so the person can try again.
    try { await endSupport(env, normEmail(user.email), id, fetchImpl); } catch (e) { console.error("Could not end support:", e.message); return json({ error: "support_failed" }, 502); }
    const old = user.sub && user.sub !== id ? user.sub : null;
    const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const keys = ["user:" + id, "code:" + id, "rl:code:" + id, "u:" + id + ":" + day(0), "u:" + id + ":" + day(1)];
    if (old) keys.push("user:" + old, "u:" + old + ":" + day(0), "u:" + old + ":" + day(1));
    for (const k of keys) await env.USAGE.delete(k);
    return json({ deleted: true }, 200, [setCookie(SESSION_COOKIE, "", 0)]);
  }

  // Saving, merging and settings count as use, so they renew the 12 months.
  const rec = await touchUser(env, user);
  rec.saved = rec.saved || [];
  const now = new Date().toISOString().slice(0, 10);

  if (path === "/api/saved") {
    const it = item(body, now);
    if (!it.id) return json({ error: "bad_request" }, 400);
    const i = rec.saved.findIndex((x) => x.id === it.id);
    if (body.on === false) { if (i >= 0) rec.saved.splice(i, 1); }
    else if (i < 0) {
      if (rec.saved.length >= MAX_SAVED) return json({ error: "full", max: MAX_SAVED }, 409);
      rec.saved.unshift(it);
    }
    await putUser(env, id, rec);
    return json({ saved: publicSaved(rec) });
  }

  if (path === "/api/saved/merge") {
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, MAX_SAVED).map((x) => item(x, now)).filter((x) => x.id);
    let skipped = 0;
    for (const it of items.reverse()) {
      if (rec.saved.some((x) => x.id === it.id)) continue;
      if (rec.saved.length >= MAX_SAVED) { skipped++; continue; }
      rec.saved.unshift(it);
    }
    await putUser(env, id, rec);
    return json({ saved: publicSaved(rec), skipped });
  }

  if (path === "/api/account/alerts") {
    if (!alertsOn(env)) return json({ error: "not_ready" }, 503);
    rec.alerts = body.on === true;
    if (body.lang === "cy" || body.lang === "en") rec.lang = body.lang;
    await putUser(env, id, rec);
    return json({ alerts: rec.alerts });
  }

  if (path === "/api/account/lang") {
    rec.lang = body.lang === "cy" ? "cy" : "en";
    await putUser(env, id, rec);
    return json({ lang: rec.lang });
  }

  return json({ error: "not_found" }, 404);
}

// ---- Email updates (built, switched off until ALERTS is "true" and a cron trigger exists) ----
// For each person who ticked "Email me updates": which saved applications changed status since we
// last told them, and which close for comments in the next 7 days. Nothing to say, no email.
const NAMES = {
  en: { Undecided: "Undecided", Permitted: "Approved", Rejected: "Refused", Withdrawn: "Withdrawn", Other: "Other" },
  cy: { Undecided: "Heb benderfynu", Permitted: "Cymeradwywyd", Rejected: "Gwrthodwyd", Withdrawn: "Tynnwyd yn ôl", Other: "Arall" },
};
const MIS = ["Ionawr", "Chwefror", "Mawrth", "Ebrill", "Mai", "Mehefin", "Gorffennaf", "Awst", "Medi", "Hydref", "Tachwedd", "Rhagfyr"];
const fmtDay = (d, lang) => { const x = new Date(d + "T12:00:00Z"); if (isNaN(x)) return d; return lang === "cy" ? x.getUTCDate() + " " + MIS[x.getUTCMonth()] + " " + x.getUTCFullYear() : x.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); };
const short = (s, n = 140) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

export function alertBlocks(lang, changed, closing, mapUrl) {
  const one = (L) => {
    const cy = L === "cy";
    const items = [
      ...changed.map(({ p, was }) => ({ title: short(p.desc), url: mapUrl + "?lang=" + L + "&saved=1", lines: [
        [p.ref, p.address || p.town, p.auth].filter(Boolean).join(" · "),
        cy ? `Statws: ${NAMES.cy[was] || was} → ${NAMES.cy[p.state] || p.state}` : `Status: ${NAMES.en[was] || was} → ${NAMES.en[p.state] || p.state}`] })),
      ...closing.map(({ p }) => ({ title: short(p.desc), url: /^https?:\/\//i.test(p.url || "") ? p.url : mapUrl + "?lang=" + L + "&saved=1", lines: [
        [p.ref, p.address || p.town, p.auth].filter(Boolean).join(" · "),
        (cy ? "Sylwadau'n cau " : "Comments close ") + fmtDay(p.close, L) + (p.close_estimated ? (cy ? " (amcangyfrif: gwiriwch gyda'r cyngor)" : " (estimated: check with the council)") : "")] })),
    ];
    const head = cy
      ? [changed.length && closing.length ? "Mae rhai o'ch ceisiadau cynllunio sydd wedi'u cadw wedi newid, ac mae rhai'n cau am sylwadau cyn bo hir." : changed.length ? "Mae rhai o'ch ceisiadau cynllunio sydd wedi'u cadw wedi newid statws." : "Mae rhai o'ch ceisiadau cynllunio sydd wedi'u cadw yn cau am sylwadau yn y 7 diwrnod nesaf.",
        "Rydych yn cael yr e-bost hwn oherwydd i chi ddewis diweddariadau ar Map Cynllunio Cymru."]
      : [changed.length && closing.length ? "Some of your saved planning applications have changed, and some close for comments soon." : changed.length ? "Some of your saved planning applications have changed status." : "Some of your saved planning applications close for comments in the next 7 days.",
        "You are getting this email because you asked for updates on Planning Map Cymru."];
    return { lang: L, lines: head, items, button: { label: cy ? "Agor eich rhestr" : "Open your saved list", url: mapUrl + "?lang=" + L + "&saved=1" } };
  };
  return lang === "cy" ? [one("cy"), one("en")] : [one("en"), one("cy")];
}

export async function runAlerts(env, { now = new Date() } = {}) {
  if (!alertsOn(env) || !emailReady(env) || !env.ASSETS) return { skipped: true };
  const site = SITE(env);
  const r = await env.ASSETS.fetch(new Request(site + "/applications.geojson"));
  if (!r.ok) return { error: "no_data" };
  const data = await r.json();
  const apps = new Map((data.features || []).map((f) => [f.properties.id, f.properties]));
  const today = now.toISOString().slice(0, 10);
  const soon = new Date(now.getTime() + 7 * 86400000).toISOString().slice(0, 10);
  const cap = parseInt(env.ALERTS_MAX || "80", 10); // Resend's free plan allows 100 emails a day
  let sent = 0, cursor, checked = 0;
  do {
    const page = await env.USAGE.list({ prefix: "user:", cursor });
    cursor = page.list_complete ? undefined : page.cursor;
    for (const k of page.keys) {
      if (!k.metadata || k.metadata.alerts !== 1) continue;
      if (sent >= cap) return { sent, checked, capped: true };
      const id = k.name.slice(5), rec = await readUser(env, id);
      if (!rec || !rec.alerts || !rec.saved || !rec.saved.length || !cleanEmail(rec.email)) continue;
      checked++;
      const changed = [], closing = [];
      for (const s of rec.saved) {
        const p = apps.get(s.id);
        if (!p) continue;
        if (p.state && p.state !== s.s) changed.push({ s, p, was: s.s });
        else if (p.open && p.close && p.close >= today && p.close <= soon && s.n !== p.close) closing.push({ s, p });
      }
      if (!changed.length && !closing.length) continue;
      const lang = rec.lang === "cy" ? "cy" : "en";
      const unsub = site + "/api/alerts/off?" + new URLSearchParams({ u: id, t: await unsubToken(env, id) });
      const subject = lang === "cy" ? "Diweddariad am eich ceisiadau cynllunio / Update on your planning applications" : "Update on your planning applications / Diweddariad am eich ceisiadau cynllunio";
      const ok = await sendEmail(env, rec.email, subject, alertBlocks(lang, changed, closing, site + "/"), { unsubscribe: unsub });
      if (!ok) continue;
      sent++;
      for (const { s, p } of changed) s.s = p.state;
      for (const { s, p } of closing) s.n = p.close; // tell them about each closing date once
      rec.last_alert = now.toISOString();
      await putUser(env, id, rec); // keeps last_used, so emails do not keep the record alive
    }
  } while (cursor);
  return { sent, checked };
}
