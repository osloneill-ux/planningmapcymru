// Tests for sign-in, saved applications and email updates, with a pretend KV store and a pretend
// Resend. No email is ever sent: every request to api.resend.com is caught by the fake fetch below.
// Run with:  node --experimental-detect-module --test test/
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { runAlerts, renderEmail, cleanEmail } from "../worker/account.js";
import { accountId, sign } from "../worker/auth.js";
import { fakeCounters } from "../tests/counters.mjs";

const ORIGIN = "https://map.planninghelp.cymru";

function memoryKV() {
  const m = new Map();
  return {
    m,
    async get(k) { const v = m.get(k); if (!v) return null; if (v.exp && v.exp * 1000 < Date.now()) { m.delete(k); return null; } return v.value; },
    async put(k, value, o = {}) { m.set(k, { value: String(value), exp: o.expiration || (o.expirationTtl ? Math.floor(Date.now() / 1000) + o.expirationTtl : 0), metadata: o.metadata }); },
    async delete(k) { m.delete(k); },
    async list({ prefix = "" } = {}) { return { keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata })), list_complete: true }; },
  };
}

const GEO = { type: "FeatureCollection", features: [
  { type: "Feature", geometry: { type: "Point", coordinates: [-3.4, 52.3] }, properties: { id: 960, ref: "P/26/1497/FUL", desc: "Holiday unit & sauna <b>", address: "Land at Llwyn-Benglog", auth: "Powys", state: "Permitted", open: 0, close: "", url: "https://example.org/960" } },
  { type: "Feature", geometry: { type: "Point", coordinates: [-3.4, 52.3] }, properties: { id: 961, ref: "P/26/1469/DIS", desc: "Discharge of condition 4", address: "Rhayader", auth: "Powys", state: "Undecided", open: 1, close: "2026-12-14", close_estimated: true, url: "https://example.org/961" } },
] };

let env, mails, realFetch = globalThis.fetch;
beforeEach(() => {
  mails = [];
  env = {
    USAGE: memoryKV(), COUNTERS: fakeCounters(),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret",
    RESEND_API_KEY: "re_test", EMAIL_FROM: "Planning Map Cymru <hello@planninghelp.cymru>",
    ALERTS: "true",
    ASSETS: { fetch: async (req) => new URL(req.url || req).pathname === "/applications.geojson" ? new Response(JSON.stringify(GEO)) : new Response("nope", { status: 404 }) },
  };
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://api.resend.com/")) { mails.push(JSON.parse(init.body)); return new Response('{"id":"x"}', { status: 200 }); }
    throw new Error("Unexpected network request in a test: " + url);
  };
});
process.on("exit", () => { globalThis.fetch = realFetch; });

function req(path, { method = "GET", body, cookie, origin = ORIGIN, ip = "1.2.3.4", ctype = "application/json" } = {}) {
  const h = new Headers({ "cf-connecting-ip": ip });
  if (origin) h.set("origin", origin);
  if (cookie) h.set("cookie", cookie);
  if (body !== undefined) h.set("content-type", ctype);
  return worker.fetch(new Request(ORIGIN + path, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), env);
}
const sessionFrom = (res) => { const c = res.headers.get("set-cookie") || ""; const m = c.match(/__Host-pmc_session=([^;]*)/); return m && m[1] ? "__Host-pmc_session=" + m[1] : null; };
const codeFrom = (mail) => mail.text.match(/\b(\d{6})\b/)[1];

async function signInByEmail(email = "Person@Example.org", lang = "en") {
  const r1 = await req("/auth/email/start", { method: "POST", body: { email, lang } });
  assert.equal(r1.status, 200);
  const code = codeFrom(mails.at(-1));
  const r2 = await req("/auth/email/verify", { method: "POST", body: { email, code } });
  assert.equal(r2.status, 200);
  return { cookie: sessionFrom(r2), code, body: await r2.json() };
}

test("account config with nothing signed in", async () => {
  const r = await req("/api/account");
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { google: true, email: true, alerts: true, signedIn: false });
});

test("email option is hidden without RESEND_API_KEY, Google still offered", async () => {
  delete env.RESEND_API_KEY;
  const j = await (await req("/api/account")).json();
  assert.equal(j.email, false);
  assert.equal(j.google, true);
  const r = await req("/auth/email/start", { method: "POST", body: { email: "a@b.org" } });
  assert.equal(r.status, 503);
  assert.equal(mails.length, 0);
});

test("email code: sent through Resend, bilingual, stored only as a hash, single use", async () => {
  const r = await req("/auth/email/start", { method: "POST", body: { email: "person@example.org", lang: "cy" } });
  assert.equal(r.status, 200);
  assert.equal(mails.length, 1);
  const m = mails[0];
  assert.deepEqual(m.to, ["person@example.org"]);
  assert.equal(m.from, "Planning Map Cymru <hello@planninghelp.cymru>");
  const code = codeFrom(m);
  assert.match(m.subject, new RegExp("^" + code + " yw eich cod"));
  assert.ok(m.html.indexOf("Map Cynllunio Cymru · Planning Map Cymru") > 0, "Welsh first when asked in Welsh");
  assert.ok(m.html.includes("Eich cod mewngofnodi") && m.html.includes("Your sign-in code"));
  // The KV store never holds the code itself.
  for (const [k, v] of env.USAGE.m) assert.ok(!v.value.includes(code) || k.startsWith("rl:"), "code found in KV under " + k);
  const id = await accountId("person@example.org");
  const stored = env.USAGE.m.get("code:" + id);
  assert.ok(stored.exp - Date.now() / 1000 <= 600 && stored.exp - Date.now() / 1000 > 590, "expires in 10 minutes");

  const ok = await req("/auth/email/verify", { method: "POST", body: { email: "PERSON@example.org ", code } });
  assert.equal(ok.status, 200);
  assert.ok(sessionFrom(ok));
  const again = await req("/auth/email/verify", { method: "POST", body: { email: "person@example.org", code } });
  assert.equal(again.status, 400, "a code works once");
});

test("wrong codes: five tries then the code is gone", async () => {
  await req("/auth/email/start", { method: "POST", body: { email: "p@example.org" } });
  const code = codeFrom(mails[0]);
  const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 4; i++) assert.equal((await req("/auth/email/verify", { method: "POST", body: { email: "p@example.org", code: wrong } })).status, 400);
  const fifth = await req("/auth/email/verify", { method: "POST", body: { email: "p@example.org", code: wrong } });
  assert.equal((await fifth.json()).error, "too_many_tries");
  const right = await req("/auth/email/verify", { method: "POST", body: { email: "p@example.org", code } });
  assert.equal(right.status, 400, "the right code no longer works after five wrong ones");
});

test("code expires after 10 minutes", async () => {
  await req("/auth/email/start", { method: "POST", body: { email: "p@example.org" } });
  const code = codeFrom(mails[0]);
  const id = await accountId("p@example.org");
  env.USAGE.m.get("code:" + id).exp = Math.floor(Date.now() / 1000) - 1;
  const r = await req("/auth/email/verify", { method: "POST", body: { email: "p@example.org", code } });
  assert.equal((await r.json()).error, "expired");
});

test("rate limits: 5 codes per email an hour, 20 per internet address", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await req("/auth/email/start", { method: "POST", body: { email: "x@example.org" }, ip: "9.9.9." + i })).status, 200);
  assert.equal((await req("/auth/email/start", { method: "POST", body: { email: "x@example.org" }, ip: "9.9.9.9" })).status, 429);
  for (let i = 0; i < 20; i++) assert.equal((await req("/auth/email/start", { method: "POST", body: { email: `n${i}@example.org` }, ip: "5.5.5.5" })).status, 200);
  assert.equal((await req("/auth/email/start", { method: "POST", body: { email: "last@example.org" }, ip: "5.5.5.5" })).status, 429);
  assert.equal(mails.length, 25);
});

test("CSRF: POSTs from another site, or with no Origin, are refused", async () => {
  assert.equal((await req("/auth/email/start", { method: "POST", body: { email: "a@b.org" }, origin: "https://evil.example" })).status, 403);
  assert.equal((await req("/auth/email/start", { method: "POST", body: { email: "a@b.org" }, origin: null })).status, 403);
  assert.equal((await req("/auth/email/start", { method: "POST", body: "email=a@b.org", ctype: "application/x-www-form-urlencoded" })).status, 400);
  const { cookie } = await signInByEmail();
  assert.equal((await req("/api/account/delete", { method: "POST", body: {}, cookie, origin: "https://evil.example" })).status, 403);
  assert.equal((await req("/api/saved", { method: "POST", body: { id: 960 }, cookie, origin: "https://evil.example" })).status, 403);
});

test("bad email addresses are refused", () => {
  assert.equal(cleanEmail("not an email"), "");
  assert.equal(cleanEmail("a@b"), "");
  assert.equal(cleanEmail(" A@Example.ORG "), "a@example.org");
});

test("save, list, unsave, cap of 200, and signed-out saves are refused", async () => {
  assert.equal((await req("/api/saved", { method: "POST", body: { id: 960 } })).status, 401);
  const { cookie } = await signInByEmail();
  let r = await req("/api/saved", { method: "POST", cookie, body: { id: 960, on: true, state: "Undecided", close: "" } });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).saved.map((x) => x.id), [960]);
  await req("/api/saved", { method: "POST", cookie, body: { id: 960, on: true, state: "Undecided" } });
  const acct = await (await req("/api/account", { cookie })).json();
  assert.equal(acct.signedIn, true);
  assert.equal(acct.account.email, "person@example.org");
  assert.equal(acct.account.saved.length, 1, "saving twice keeps one");
  assert.equal(acct.account.saved[0].state, "Undecided");
  r = await req("/api/saved", { method: "POST", cookie, body: { id: 960, on: false } });
  assert.deepEqual((await r.json()).saved, []);
  for (let i = 1; i <= 200; i++) await req("/api/saved", { method: "POST", cookie, body: { id: i, state: "Undecided" } });
  r = await req("/api/saved", { method: "POST", cookie, body: { id: 5000 } });
  assert.equal(r.status, 409);
  assert.equal((await req("/api/saved", { method: "POST", cookie, body: { id: "x" } })).status, 400);
});

test("merge saves kept on the device", async () => {
  const { cookie } = await signInByEmail();
  await req("/api/saved", { method: "POST", cookie, body: { id: 1, state: "Undecided" } });
  const r = await req("/api/saved/merge", { method: "POST", cookie, body: { items: [{ id: 2, state: "Permitted" }, { id: 1 }, { id: "bad" }] } });
  assert.deepEqual((await r.json()).saved.map((x) => x.id).sort(), [1, 2]);
});

test("Google and email sign-ins with the same address share one account", async () => {
  const { cookie } = await signInByEmail("same@example.org");
  await req("/api/saved", { method: "POST", cookie, body: { id: 960, state: "Undecided" } });
  // A Google session for the same address (as auth.js's callback would make it).
  const g = await sign({ sub: "1234567890", email: "same@example.org", via: "google", exp: Math.floor(Date.now() / 1000) + 3600 }, env.SESSION_SECRET);
  const j = await (await req("/api/account", { cookie: "__Host-pmc_session=" + encodeURIComponent(g) })).json();
  assert.deepEqual(j.account.saved.map((x) => x.id), [960]);
  // and the letter writer sees an email-code sign-in too
  const me = await (await req("/auth/me", { cookie })).json();
  assert.equal(me.email, "same@example.org");
});

test("Google sign-in callback joins the same account (mocked Google token exchange)", async () => {
  const { cookie } = await signInByEmail("g@example.org");
  await req("/api/saved", { method: "POST", cookie, body: { id: 961, state: "Undecided" } });
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const idt = b64({ alg: "none" }) + "." + b64({ aud: "gid", iss: "https://accounts.google.com", exp: Date.now() / 1000 + 600, sub: "g-sub-1", email: "G@example.org", email_verified: true }) + ".sig";
  const { handleAuth } = await import("../worker/auth.js");
  const start = await handleAuth(new Request(ORIGIN + "/auth/google/start?next=/%3Flang%3Dcy"), env);
  const state = decodeURIComponent(start.headers.get("set-cookie").match(/__Host-pmc_state=([^;]*)/)[1]).split("|")[0];
  const cb = await handleAuth(new Request(ORIGIN + "/auth/google/callback?code=abc&state=" + state, { headers: { cookie: "__Host-pmc_state=" + encodeURIComponent(state + "|/?lang=cy") } }), env,
    async () => new Response(JSON.stringify({ id_token: idt })));
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get("location"), "/?lang=cy");
  const gcookie = sessionFrom(cb);
  const j = await (await req("/api/account", { cookie: gcookie })).json();
  assert.equal(j.account.email, "g@example.org");
  assert.deepEqual(j.account.saved.map((x) => x.id), [961]);
  assert.deepEqual(j.account.via.sort(), ["email", "google"]);
});

test("old Google-only records are moved to the shared account", async () => {
  await env.USAGE.put("user:old-sub", JSON.stringify({ email: "old@example.org", first_used: "2026-12-01T00:00:00Z", letters: 3 }));
  const g = await sign({ sub: "old-sub", email: "old@example.org", exp: Math.floor(Date.now() / 1000) + 3600 }, env.SESSION_SECRET);
  const cookie = "__Host-pmc_session=" + encodeURIComponent(g);
  await req("/api/saved", { method: "POST", cookie, body: { id: 960 } });
  const id = await accountId("old@example.org");
  const rec = JSON.parse(env.USAGE.m.get("user:" + id).value);
  assert.equal(rec.letters, 3);
  assert.equal(env.USAGE.m.has("user:old-sub"), false);
});

test("records expire 12 months after last use", async () => {
  const { cookie } = await signInByEmail();
  await req("/api/saved", { method: "POST", cookie, body: { id: 960 } });
  const id = await accountId("person@example.org");
  const left = env.USAGE.m.get("user:" + id).exp - Date.now() / 1000;
  assert.ok(left > 364 * 86400 && left <= 365 * 86400);
});

test("delete removes the KV records and signs out", async () => {
  const { cookie } = await signInByEmail();
  await req("/api/saved", { method: "POST", cookie, body: { id: 960 } });
  const id = await accountId("person@example.org");
  assert.ok(env.USAGE.m.has("user:" + id));
  const r = await req("/api/account/delete", { method: "POST", cookie, body: {} });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie"), /__Host-pmc_session=; .*Max-Age=0/);
  assert.equal(env.USAGE.m.has("user:" + id), false);
  assert.equal([...env.USAGE.m.keys()].some((k) => k.includes(id) && !k.startsWith("rl:")), false);
  // A fresh sign-in starts with an empty list.
  const j = (await signInByEmail()).body;
  assert.deepEqual(j.account.saved, []);
});

test("sign out clears the cookie", async () => {
  const { cookie } = await signInByEmail();
  const r = await req("/api/account/signout", { method: "POST", cookie, body: {} });
  assert.match(r.headers.get("set-cookie"), /Max-Age=0/);
});

test("sign out never sends people to another website", async () => {
  const to = async (next) => new URL((await worker.fetch(new Request("https://map.test/auth/logout?next=" + encodeURIComponent(next)), {})).headers.get("location"), "https://map.test/").href;
  for (const bad of ["https://evil.test/", "//evil.test", "/\\evil.test", "/\t/evil.test", "/\n/evil.test", "/\r/evil.test"]) assert.equal(await to(bad), "https://map.test/", JSON.stringify(bad));
  assert.equal(await to("/guide?lang=cy"), "https://map.test/guide?lang=cy");
});

test("email updates: switched off by ALERTS=false", async () => {
  env.ALERTS = "false";
  const { cookie } = await signInByEmail();
  assert.equal((await req("/api/account/alerts", { method: "POST", cookie, body: { on: true } })).status, 503);
  const n = mails.length;
  assert.deepEqual(await runAlerts(env), { skipped: true });
  assert.equal(mails.length, n);
});

test("email updates: status changes and closing dates, once each, with unsubscribe", async () => {
  const { cookie } = await signInByEmail("watch@example.org", "en");
  await req("/api/saved", { method: "POST", cookie, body: { id: 960, state: "Undecided" } });
  await req("/api/saved", { method: "POST", cookie, body: { id: 961, state: "Undecided", close: "2026-12-14" } });
  const other = (await signInByEmail("quiet@example.org")).cookie; // saved things but did not opt in
  await req("/api/saved", { method: "POST", cookie: other, body: { id: 960, state: "Undecided" } });
  assert.equal((await req("/api/account/alerts", { method: "POST", cookie, body: { on: true } })).status, 200);
  mails = [];
  const out = await runAlerts(env, { now: new Date("2026-12-10T08:00:00Z") });
  assert.equal(out.sent, 1);
  const m = mails[0];
  assert.deepEqual(m.to, ["watch@example.org"]);
  assert.match(m.text, /Status: Undecided → Approved/);
  assert.match(m.text, /Comments close 14 December 2026 \(estimated/);
  assert.match(m.text, /Statws: Heb benderfynu → Cymeradwywyd/);
  assert.ok(m.html.includes("Holiday unit &amp; sauna &lt;b&gt;"), "application text is escaped");
  assert.match(m.headers["List-Unsubscribe"], /^<https:\/\/map\.planninghelp\.cymru\/api\/alerts\/off\?u=a[0-9a-f]{32}&t=[0-9a-f]{32}>$/);
  assert.ok(m.html.includes("Unsubscribe from these emails"));
  // Nothing new: no second email.
  mails = [];
  assert.equal((await runAlerts(env, { now: new Date("2026-12-11T08:00:00Z") })).sent, 0);
  // Unsubscribe link: GET only asks, POST turns emails off.
  const link = m.headers["List-Unsubscribe"].slice(1, -1).replace(ORIGIN, "");
  const page = await req(link, { origin: null });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form method="post"/);
  let acct = await (await req("/api/account", { cookie })).json();
  assert.equal(acct.account.alerts, true);
  const post = await req(link, { method: "POST", origin: null, body: "List-Unsubscribe=One-Click", ctype: "application/x-www-form-urlencoded" });
  assert.equal(post.status, 200);
  acct = await (await req("/api/account", { cookie })).json();
  assert.equal(acct.account.alerts, false);
  assert.equal((await req(link.replace(/t=[0-9a-f]+/, "t=" + "0".repeat(32)), { origin: null })).status, 400);
});

test("rendered emails carry both languages and the footer", () => {
  const { html, text } = renderEmail([{ lang: "en", lines: ["Hello"] }, { lang: "cy", lines: ["Helo"] }]);
  assert.ok(html.includes("Planning Map Cymru · Map Cynllunio Cymru"));
  assert.ok(text.includes("not part of any council") && text.includes("Nid yw'n rhan o unrhyw gyngor"));
});

test("letter writer keeps working (draft needs sign-in, either method)", async () => {
  env.AI = { run: async () => ({ response: "[Your name]\nDear Sir or Madam" }) };
  const body = { app: { desc: "A shed", ref: "R1", auth: "Powys" }, text: "This is a long enough comment about the shed." };
  assert.equal((await req("/api/draft", { method: "POST", body })).status, 401);
  const { cookie } = await signInByEmail();
  const r = await req("/api/draft", { method: "POST", body, cookie });
  assert.equal(r.status, 200);
});

test("guesses and code requests sent all at once still count one by one", async () => {
  const post = (path, body, i = 0) => req("/auth/email/" + path, { method: "POST", body, ip: "7.7.7." + i });
  await post("start", { email: "p@example.org" });
  const code = codeFrom(mails[0]) === "000000" ? "111111" : "000000";
  const guesses = await Promise.all(Array.from({ length: 50 }, (_, i) => post("verify", { email: "p@example.org", code }, i)));
  const heard = (await Promise.all(guesses.map(async (r) => [r.status, (await r.json()).error]))).filter(([status, error]) => status === 400 && error !== "expired");
  assert.equal(heard.length, 5);
  const starts = await Promise.all(Array.from({ length: 20 }, (_, i) => post("start", { email: "q@example.org" }, i)));
  assert.equal(starts.filter((r) => r.status === 200).length, 5);
});
