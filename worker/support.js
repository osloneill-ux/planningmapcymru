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
  if (!r.ok) throw new Error(`Stripe ${method} ${path.split("/")[0]}: ${r.status}`);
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
  const rec = { customer: null, year_until: 0, year_pi: null, sub_id: null, sub_until: 0, ...(await getSupporter(env, id)), ...changes };
  await env.USAGE.put(key(id), JSON.stringify(rec), { expiration: Math.max(paidUntil(rec), nowS()) + KEEP });
}

const yearAfter = (t) => { const d = new Date(t * 1000); d.setUTCFullYear(d.getUTCFullYear() + 1); return Math.floor(d.getTime() / 1000); };

// Both of these record what Stripe says now, so repeated or late messages do no harm.
export async function applySession(env, session, fetchImpl = fetch) {
  const s = await stripe(env, "GET", "checkout/sessions/" + session.id, { expand: ["subscription", "payment_intent.latest_charge"] }, fetchImpl);
  if (!ours(s) || s.status !== "complete" || s.payment_status === "unpaid") return;
  if (s.mode === "subscription") { if (s.subscription) await applySubscription(env, s.subscription); return; }
  const pi = s.payment_intent;
  if (pi && pi.latest_charge && pi.latest_charge.refunded) return;
  const id = s.metadata.account, until = yearAfter(s.created), rec = await getSupporter(env, id);
  if (rec && rec.year_until >= until) return;
  await update(env, id, { customer: s.customer, year_until: until, year_pi: pi ? pi.id : null });
}

export async function applySubscription(env, sub) {
  if (!ours(sub)) return;
  const id = sub.metadata.account;
  if (["active", "trialing", "past_due"].includes(sub.status)) {
    await update(env, id, { customer: sub.customer, sub_id: sub.id, sub_until: sub.items.data[0].current_period_end + GRACE });
    return;
  }
  // Ended. Only matters if it is the subscription on record (the account may have been deleted).
  const rec = await getSupporter(env, id);
  if (rec && rec.sub_id === sub.id) await update(env, id, { sub_until: sub.ended_at || 0 });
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
