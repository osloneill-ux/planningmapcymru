// Supporters: £6 a month or £50 for the year, paid through Stripe's own payment page.
// Card details never reach this Worker. No libraries: Stripe is called with fetch.
//
// Kept in KV (USAGE), key "supporter:<id>" (the account id from auth.js): Stripe's customer,
// subscription and payment numbers, and the dates support is paid until. Expires 12 months after
// support ends. Every payment this site starts is marked product "pmc-supporter", so payments for
// anything else on the same Stripe account are ignored.
//
// Needs two Cloudflare secrets: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET. Until both are set,
// nobody is asked for support and nothing is limited.
//
// Routes:
//   GET  /api/support/start?plan=month|year&next=   to Stripe's payment page (or to sign-in first)
//   GET  /api/support/return?session_id=&next=      back from Stripe: records the payment
//   GET  /api/support/manage?next=                  Stripe's page for cancelling or changing a card
//   GET  /api/support/check?next=                   after signing in: the page says if support was found
//   POST /api/stripe/webhook                        messages from Stripe
// People come back to "next" with ?support=thanks, already, pending, check or failed (site/support.js).

import { currentUser, accountId, cookie, setCookie, redirect, sign, verify } from "./auth.js";

const API = "https://api.stripe.com/v1/";
const API_VERSION = "2026-12-16.endive";
const PRODUCT = "pmc-supporter";
const DAY = 86400;
const GRACE = 2 * DAY;        // time for a monthly renewal to go through
const KEEP = 365 * DAY;       // how long a record is kept after support ends
const TOLERANCE = 300;        // oldest webhook message accepted, in seconds

const enc = new TextEncoder();
const nowS = () => Math.floor(Date.now() / 1000);
const ours = (o) => !!(o && o.metadata && o.metadata.product === PRODUCT && o.metadata.account);

export const paymentsOn = (env) => !!(env.SESSION_SECRET && env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.USAGE);

// Stripe takes form fields, with nested ones written as a[b] and list[0].
function formFields(value, name = "", out = new URLSearchParams()) {
  if (value === undefined || value === null) return out;
  if (typeof value === "object") for (const [k, v] of Object.entries(value)) formFields(v, name ? `${name}[${k}]` : k, out);
  else out.append(name, String(value));
  return out;
}
export async function stripe(env, method, path, params = {}, fetchImpl = fetch) {
  const form = formFields(params).toString(), get = method === "GET";
  // STRIPE_API_URL is only for local testing against a fake Stripe; leave it unset in Cloudflare.
  const r = await fetchImpl((env.STRIPE_API_URL || API) + path + (get && form ? "?" + form : ""), {
    method,
    headers: { authorization: "Bearer " + env.STRIPE_SECRET_KEY, "stripe-version": API_VERSION, "content-type": "application/x-www-form-urlencoded" },
    body: get ? undefined : form,
  });
  if (!r.ok) {
    const why = await r.json().then((j) => j.error.message, () => "");
    throw new Error(`Stripe ${method} ${path.split("/")[0]}: ${r.status} ${why}`);
  }
  return r.json();
}

// ---- Records ----
const key = (id) => "supporter:" + id;
export async function getSupporter(env, id) {
  return JSON.parse((await env.USAGE.get(key(id))) || "null");
}
const paidUntil = (rec) => Math.max(rec.year_until || 0, rec.sub_until || 0);
export const isActive = (rec, now = nowS()) => !!rec && paidUntil(rec) > now;

async function update(env, id, changes) {
  const old = await getSupporter(env, id);
  const rec = { customer: null, year_until: 0, year_pi: null, sub_id: null, sub_until: 0, ...old, ...changes };
  // Several messages arrive at once for one payment, and KV allows one write a second per key.
  if (JSON.stringify(rec) === JSON.stringify(old)) return rec;
  try { await env.USAGE.put(key(id), JSON.stringify(rec), { expiration: Math.max(paidUntil(rec), nowS()) + KEEP }); }
  catch (e) { throw Object.assign(e, { record: rec }); } // the return page can still trust what Stripe said
  return rec;
}

const yearAfter = (t) => { const d = new Date(t * 1000); d.setUTCFullYear(d.getUTCFullYear() + 1); return Math.floor(d.getTime() / 1000); };

// Both of these record what Stripe says now, so repeated or late messages do no harm.
// They return the person's record as it now stands (the store itself can lag behind a write).
export async function applySession(env, session, fetchImpl = fetch) {
  const s = await stripe(env, "GET", "checkout/sessions/" + session.id, { expand: ["subscription", "payment_intent.latest_charge"] }, fetchImpl);
  if (!ours(s) || s.status !== "complete" || s.payment_status === "unpaid") return null;
  if (s.mode === "subscription") return s.subscription ? applySubscription(env, s.subscription) : null;
  const pi = s.payment_intent;
  if (pi && pi.latest_charge && pi.latest_charge.refunded) return null;
  const id = s.metadata.account, until = yearAfter(s.created), rec = await getSupporter(env, id);
  if (rec && rec.year_until >= until) return rec;
  return update(env, id, { customer: s.customer, year_until: until, year_pi: pi ? pi.id : null });
}

export async function applySubscription(env, sub) {
  if (!ours(sub)) return null;
  const id = sub.metadata.account;
  if (["active", "trialing", "past_due"].includes(sub.status)) {
    return update(env, id, { customer: sub.customer, sub_id: sub.id, sub_until: sub.items.data[0].current_period_end + GRACE });
  }
  // Ended. Only matters if it is the subscription on record (the account may have been deleted).
  const rec = await getSupporter(env, id);
  return rec && rec.sub_id === sub.id ? update(env, id, { sub_until: sub.ended_at || 0 }) : rec;
}

async function applyRefund(env, charge, fetchImpl) {
  if (!charge.payment_intent) return;
  const pi = await stripe(env, "GET", "payment_intents/" + charge.payment_intent, { expand: ["latest_charge"] }, fetchImpl);
  if (!ours(pi) || !pi.latest_charge || !pi.latest_charge.refunded) return;
  const rec = await getSupporter(env, pi.metadata.account);
  if (rec && rec.year_pi === pi.id) await update(env, pi.metadata.account, { year_until: 0 });
}

// ---- Messages from Stripe ----
export async function verifyStripe(rawBody, header, secret, now = nowS()) {
  const parts = String(header || "").split(",").map((p) => p.trim().split("="));
  const t = (parts.find(([k]) => k === "t") || [])[1];
  if (!/^\d+$/.test(t || "") || Math.abs(now - Number(t)) > TOLERANCE) return false;
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  for (const [name, hex] of parts) {
    if (name !== "v1" || !/^[0-9a-f]{64}$/.test(hex || "")) continue;
    const sig = Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));
    if (await crypto.subtle.verify("HMAC", k, sig, enc.encode(`${t}.${rawBody}`))) return true;
  }
  return false;
}

export async function handleWebhook(request, env, fetchImpl = fetch) {
  const raw = await request.text();
  if (!(await verifyStripe(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET))) return new Response("Bad signature", { status: 400 });
  try {
    const { type, data: { object } } = JSON.parse(raw);
    if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
      if (ours(object)) await applySession(env, object, fetchImpl);
    } else if (/^customer\.subscription\.(created|updated|deleted)$/.test(type)) {
      if (ours(object)) await applySubscription(env, await stripe(env, "GET", "subscriptions/" + object.id, {}, fetchImpl));
    } else if (type === "charge.refunded") await applyRefund(env, object, fetchImpl);
    return new Response("ok");
  } catch (e) {
    console.error("Stripe webhook failed:", e.message); // Stripe sends it again later
    return new Response("Try again", { status: 500 });
  }
}

// ---- Supporter status, for /api/account ----
// Cloudflare's store can take a minute to show a new record, so coming back from paying also sets
// a signed cookie that lasts 10 minutes.
const COOKIE = "__Host-pmc_supporter";
export async function supportStatus(request, env, id) {
  if (!paymentsOn(env)) return { payments: false };
  if (!id) return { payments: true };
  const c = await verify(cookie(request, COOKIE), env.SESSION_SECRET);
  if (c && c.supporter === id) return { payments: true, supporter: true };
  try { return { payments: true, supporter: isActive(await getSupporter(env, id)) }; }
  catch { return { payments: true }; } // unknown: the page then asks for nothing
}

// This account's subscriptions that haven't ended, straight from Stripe: our own record can be
// missing or out of date for a while. Checkout always uses the account's email address.
async function liveSubscriptions(env, email, id, rec, fetchImpl) {
  const { data } = await stripe(env, "GET", "customers", { email, limit: 100 }, fetchImpl);
  const customers = new Set(data.map((c) => c.id));
  if (rec && rec.customer) customers.add(rec.customer);
  const found = [];
  for (const customer of customers) {
    const subs = await stripe(env, "GET", "subscriptions", { customer, limit: 100 }, fetchImpl);
    found.push(...subs.data.filter((s) => ours(s) && s.metadata.account === id));
  }
  return found;
}

// Before an account is deleted: stop every monthly payment, then delete the supporter record.
// Throws if that can't be confirmed, and then nothing must be deleted.
export async function endSupport(env, email, id, fetchImpl = fetch) {
  const rec = await getSupporter(env, id);
  if (!paymentsOn(env) && !(rec && rec.sub_id)) { if (rec) await env.USAGE.delete(key(id)); return; }
  for (const s of await liveSubscriptions(env, email, id, rec, fetchImpl)) await stripe(env, "DELETE", "subscriptions/" + s.id, {}, fetchImpl);
  await env.USAGE.delete(key(id));
}

// ---- Paying ----
const PLANS = {
  month: { mode: "subscription", name: "Planning Map Cymru supporter (monthly)", price: { unit_amount: 600, recurring: { interval: "month" } } },
  year: { mode: "payment", name: "Planning Map Cymru supporter (12 months)", price: { unit_amount: 5000 } },
};

// Only an address on this site, never another website.
function localUrl(next, origin) {
  try { const u = new URL(next || "/", origin); if (u.origin === origin) return u; } catch { /* not an address */ }
  return new URL("/", origin);
}

function checkout(plan, user, id, customer, origin, next) {
  const p = PLANS[plan], metadata = { product: PRODUCT, account: id };
  return {
    mode: p.mode,
    line_items: [{ quantity: 1, price_data: { currency: "gbp", product_data: { name: p.name }, ...p.price } }],
    metadata,
    ...(p.mode === "subscription" ? { subscription_data: { metadata } } : { payment_intent_data: { metadata } }),
    ...(customer ? { customer } : { customer_email: user.email, ...(p.mode === "payment" ? { customer_creation: "always" } : {}) }),
    locale: "en-GB", // Stripe has no Welsh
    success_url: `${origin}/api/support/return?session_id={CHECKOUT_SESSION_ID}&next=${encodeURIComponent(next.pathname + next.search)}`,
    cancel_url: next.href,
  };
}

// Returns a Response for the routes it owns, or null for everything else.
export async function handleSupport(request, env, url = new URL(request.url), fetchImpl = fetch) {
  const hook = url.pathname === "/api/stripe/webhook";
  if (!hook && !url.pathname.startsWith("/api/support/")) return null;
  if (!paymentsOn(env)) return new Response("Payments are not set up yet.", { status: 503 });
  if (request.method !== (hook ? "POST" : "GET")) return new Response("Method not allowed", { status: 405 });
  if (hook) return handleWebhook(request, env, fetchImpl);

  const q = url.searchParams, next = localUrl(q.get("next"), url.origin), action = url.pathname.slice("/api/support/".length);
  if (!["start", "return", "manage", "check"].includes(action)) return new Response("Not found", { status: 404 });
  const back = (support, cookies) => { const u = new URL(next); u.searchParams.set("support", support); return redirect(u.href, cookies); };
  if (action === "check") return back("check");
  const plan = q.get("plan");
  if (action === "start" && !Object.hasOwn(PLANS, plan || "")) return new Response("Unknown plan", { status: 400 });

  const user = await currentUser(request, env);
  if (!user) {
    if (action !== "start") return back(action === "return" ? "pending" : "check");
    const cy = next.pathname.startsWith("/cy/") || next.searchParams.get("lang") === "cy";
    return redirect(url.origin + "/?" + new URLSearchParams({ support: "signin", plan, next: next.pathname + next.search, lang: cy ? "cy" : "en" }));
  }
  const id = await accountId(user.email);

  if (action === "return") {
    const thanks = async () => back("thanks", [setCookie(COOKIE, await sign({ supporter: id, exp: nowS() + 600 }, env.SESSION_SECRET), 600)]);
    try {
      const session = q.get("session_id") || "";
      if (!/^cs_[A-Za-z0-9_]+$/.test(session)) return back("pending");
      const s = await stripe(env, "GET", "checkout/sessions/" + session, {}, fetchImpl);
      if (!ours(s) || s.metadata.account !== id) return back("pending");
      if (!isActive(await applySession(env, s, fetchImpl))) return back("pending");
      return await thanks();
    } catch (e) {
      console.error("Return from Stripe failed:", e.message); // Stripe's own message will still record the payment
      return isActive(e.record) ? thanks() : back("pending");
    }
  }

  try {
    const rec = await getSupporter(env, id);
    if (action === "manage") {
      if (!rec || !rec.customer) return back("check");
      return redirect((await stripe(env, "POST", "billing_portal/sessions", { customer: rec.customer, return_url: next.href }, fetchImpl)).url);
    }
    if ((await supportStatus(request, env, id)).supporter) return back("already");
    if (env.LIMITER && !(await env.LIMITER.limit({ key: "support:" + id })).success) return back("failed");
    // Never start a second monthly payment because a message from Stripe went missing.
    for (const s of await liveSubscriptions(env, user.email, id, rec, fetchImpl)) if (isActive(await applySubscription(env, s))) return back("already");
    return redirect((await stripe(env, "POST", "checkout/sessions", checkout(plan, user, id, rec && rec.customer, url.origin, next), fetchImpl)).url);
  } catch (e) {
    console.error("Support page failed:", e.message);
    return back("failed");
  }
}
