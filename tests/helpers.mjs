// Stand-ins for Cloudflare KV and Stripe, shared by the Worker tests.
import { createHmac } from "node:crypto";

export const NOW = Math.floor(Date.now() / 1000);
export const DAY = 86400;

export function fakeKV() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } };
}
export const fakeEnv = (extra = {}) => ({
  SESSION_SECRET: "session-secret", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", USAGE: fakeKV(), ...extra,
});
// replies: { "GET checkout/sessions/cs_1": object, or a function of the sent form }
export function fakeStripe(replies) {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = new URL(url), key = `${init.method || "GET"} ${u.pathname.replace("/v1/", "")}`;
    const form = new URLSearchParams(init.body || u.search);
    calls.push({ key, form, headers: init.headers });
    let r = replies[key];
    if (typeof r === "function") r = r(form);
    return r ? Response.json(r) : Response.json({ error: { message: "no" } }, { status: 500 });
  };
  f.calls = calls;
  return f;
}
export const signature = (body, secret = "whsec_x", t = NOW) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
export function webhook(type, object, sig) {
  const body = JSON.stringify({ id: "evt_1", type, data: { object } });
  return new Request("https://map.test/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": sig || signature(body) } });
}
export const META = { product: "pmc-supporter", account: "a1" };
export const yearSession = (over = {}) => ({
  id: "cs_1", mode: "payment", status: "complete", payment_status: "paid", created: NOW, customer: "cus_1", metadata: META,
  payment_intent: { id: "pi_1", metadata: META, latest_charge: { id: "ch_1", refunded: false } }, ...over,
});
export const subscription = (over = {}) => ({
  id: "sub_1", status: "active", customer: "cus_1", metadata: META, ended_at: null,
  items: { data: [{ current_period_end: NOW + 30 * DAY }] }, ...over,
});
