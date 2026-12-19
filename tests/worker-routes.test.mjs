import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { handleSupport, getSupporter, applySubscription, applySession } from "../worker/support.js";
import { handleAccount } from "../worker/account.js";
import { sign, accountId } from "../worker/auth.js";
import { NOW, fakeEnv, fakeStripe, yearSession, subscription } from "./helpers.mjs";

const O = "https://map.test", EMAIL = "someone@example.com", ID = await accountId(EMAIL);
const MINE = { product: "pmc-supporter", account: ID };
const login = async (email = EMAIL) => "__Host-pmc_session=" + (await sign({ sub: "1", email, exp: NOW + 999 }, "session-secret"));
async function go(path, { env = fakeEnv(), f = fakeStripe({}), cookie = "", method = "GET" } = {}) {
  const request = new Request(O + path, { method, headers: { cookie } });
  const r = await handleSupport(request, env, new URL(request.url), f);
  return { r, to: r && r.headers.get("location") && new URL(r.headers.get("location"), O) };
}
const account = async (env, cookie) => (await handleAccount(new Request(O + "/api/account", { headers: { cookie } }), env)).json();
const subs = (...data) => ({ "GET customers": { data: data.length ? [{ id: "cus_1" }] : [] }, "GET subscriptions": { data } });
const CHECKOUT = { ...subs(), "POST checkout/sessions": { url: "https://checkout.stripe.com/pay" } };
const form = (f) => Object.fromEntries(f.calls.find((c) => c.key === "POST checkout/sessions").form);
const keys = (f) => f.calls.map((c) => c.key);

test("other addresses are left alone", async () => assert.equal((await go("/api/draft")).r, null));

test("paying while signed out goes to sign-in and remembers the choice", async () => {
  const { to } = await go("/api/support/start?plan=year&next=" + encodeURIComponent("/cy/powys/applications/x"));
  assert.equal(to.origin + to.pathname, O + "/");
  assert.deepEqual(Object.fromEntries(to.searchParams), { support: "signin", plan: "year", next: "/cy/powys/applications/x", lang: "cy" });
});

test("£6 a month renews", async () => {
  const f = fakeStripe(CHECKOUT), { to } = await go("/api/support/start?plan=month&next=/%3Fapp%3Dx", { f, cookie: await login() });
  assert.equal(to.href, "https://checkout.stripe.com/pay");
  const sent = form(f);
  assert.equal(sent.mode, "subscription");
  assert.equal(sent["line_items[0][price_data][unit_amount]"], "600");
  assert.equal(sent["line_items[0][price_data][currency]"], "gbp");
  assert.equal(sent["line_items[0][price_data][recurring][interval]"], "month");
  assert.equal(sent["metadata[account]"], ID);
  assert.equal(sent["subscription_data[metadata][account]"], ID);
  assert.equal(sent.customer_creation, undefined);
  assert.equal(sent.success_url, O + "/api/support/return?session_id={CHECKOUT_SESSION_ID}&next=%2F%3Fapp%3Dx");
  assert.equal(sent.cancel_url, O + "/?app=x");
});

test("£50 for the year is one payment", async () => {
  const f = fakeStripe(CHECKOUT);
  await go("/api/support/start?plan=year&next=/", { f, cookie: await login() });
  const sent = form(f);
  assert.equal(sent.mode, "payment");
  assert.equal(sent["line_items[0][price_data][unit_amount]"], "5000");
  assert.equal(sent["line_items[0][price_data][recurring][interval]"], undefined);
  assert.equal(sent["payment_intent_data[metadata][account]"], ID);
  assert.equal(sent.customer_creation, "always");
});

test("any other plan is refused", async () => assert.equal((await go("/api/support/start?plan=free", { cookie: await login() })).r.status, 400));

test("a supporter is not charged twice", async () => {
  const env = fakeEnv(), f = fakeStripe(CHECKOUT);
  await applySubscription(env, subscription({ metadata: MINE }));
  const { to } = await go("/api/support/start?plan=month&next=/guide", { env, f, cookie: await login() });
  assert.equal(to.href, O + "/guide?support=already");
  assert.equal(f.calls.length, 0);
});

test("return addresses stay on this site", async () => {
  for (const bad of ["https://evil.example", "//evil.example", "/\t/evil.example", "/.//evil.example", "\\\\evil.example"]) {
    const { to } = await go("/api/support/start?plan=month&next=" + encodeURIComponent(bad), { cookie: await login() });
    assert.equal(to.origin, O, bad);
    assert.equal(to.searchParams.get("support"), "failed");
  }
});

test("coming back from paying works at once, before the store catches up", async () => {
  const env = fakeEnv(), s = yearSession({ metadata: MINE }), f = fakeStripe({ "GET checkout/sessions/cs_1": s });
  const { r, to } = await go("/api/support/return?session_id=cs_1&next=/guide", { env, f, cookie: await login() });
  assert.equal(to.href, O + "/guide?support=thanks");
  assert.ok(await getSupporter(env, ID));
  const extra = r.headers.get("set-cookie").split(";")[0];
  assert.match(r.headers.get("set-cookie"), /^__Host-pmc_supporter=.*Max-Age=600;.*HttpOnly; Secure/);
  env.USAGE.m.clear();
  assert.equal((await account(env, (await login()) + "; " + extra)).supporter, true);
  assert.equal((await account(env, (await login("other@example.com")) + "; " + extra)).supporter, false);
});

test("someone else's payment is not accepted", async () => {
  const f = fakeStripe({ "GET checkout/sessions/cs_1": yearSession({ metadata: { ...MINE, account: "someone-else" } }) });
  const { r, to } = await go("/api/support/return?session_id=cs_1&next=/", { f, cookie: await login() });
  assert.equal(to.searchParams.get("support"), "pending");
  assert.equal(r.headers.get("set-cookie"), null);
});

test("a payment that can't be confirmed yet says so", async () => {
  const { to } = await go("/api/support/return?session_id=cs_1&next=/", { cookie: await login() });
  assert.equal(to.searchParams.get("support"), "pending");
  const bad = await go("/api/support/return?session_id=..%2Fcustomers&next=/", { cookie: await login() });
  assert.equal(bad.to.searchParams.get("support"), "pending");
});

test("managing support opens Stripe's page for that customer", async () => {
  const env = fakeEnv(), f = fakeStripe({ "POST billing_portal/sessions": { url: "https://billing.stripe.com/x" } });
  assert.equal((await go("/api/support/manage?next=/", { env, f, cookie: await login() })).to.searchParams.get("support"), "check");
  await applySubscription(env, subscription({ metadata: MINE }));
  assert.equal((await go("/api/support/manage?next=/", { env, f, cookie: await login() })).to.href, "https://billing.stripe.com/x");
  assert.equal(f.calls[0].form.get("customer"), "cus_1");
});

const del = async (env, f) => handleAccount(new Request(O + "/api/account/delete", { method: "POST", body: "{}", headers: { origin: O, "content-type": "application/json", cookie: await login() } }), env, undefined, f);

test("deleting an account stops its monthly payment first", async () => {
  const env = fakeEnv(), mine = subscription({ metadata: MINE });
  await env.USAGE.put("user:" + ID, "{}"); await applySubscription(env, mine);
  const f = fakeStripe({ ...subs(mine), "DELETE subscriptions/sub_1": {} });
  assert.equal((await del(env, f)).status, 200);
  assert.ok(keys(f).includes("DELETE subscriptions/sub_1"));
  assert.equal(env.USAGE.m.size, 0);
});

test("an account with an already cancelled subscription can be deleted", async () => {
  const env = fakeEnv(); await applySubscription(env, subscription({ metadata: MINE }));
  const f = fakeStripe({ "GET customers": { data: [] }, "GET subscriptions": { data: [] } });
  assert.equal((await del(env, f)).status, 200);
});

test("if the payment can't be stopped, nothing is deleted", async () => {
  const env = fakeEnv(); await env.USAGE.put("user:" + ID, "{}"); await applySubscription(env, subscription({ metadata: MINE }));
  const r = await del(env, fakeStripe({}));
  assert.equal(r.status, 502);
  assert.equal((await r.json()).error, "support_failed");
  assert.equal(env.USAGE.m.size, 2);
});

test("a one-year supporter's account and record can be deleted", async () => {
  const env = fakeEnv(), s = yearSession({ metadata: MINE });
  await applySession(env, s, fakeStripe({ "GET checkout/sessions/cs_1": s }));
  assert.equal((await del(env, fakeStripe(subs()))).status, 200);
  assert.equal(env.USAGE.m.size, 0);
});

test("without Stripe settings everything else works as before", async () => {
  const env = fakeEnv({ STRIPE_SECRET_KEY: undefined });
  assert.equal((await account(env, "")).payments, false);
  assert.equal("supporter" in (await account(env, await login())), false);
  for (const p of ["/api/support/start?plan=month", "/api/support/return", "/api/support/manage"]) assert.equal((await go(p, { env })).r.status, 503, p);
  assert.equal((await go("/api/stripe/webhook", { env, method: "POST" })).r.status, 503);
  assert.equal((await worker.fetch(new Request(O + "/api/draft", { method: "POST", body: "{}" }), env)).status, 401);
  assert.equal((await worker.fetch(new Request(O + "/api/support/start"), env)).status, 503);
});

test("a failed lookup is unknown, not 'no'", async () => {
  const env = fakeEnv(), get = env.USAGE.get;
  env.USAGE.get = async (k) => { if (k.startsWith("supporter:")) throw new Error("kv"); return get(k); };
  const a = await account(env, await login());
  assert.equal(a.payments, true); assert.equal(a.signedIn, true); assert.equal("supporter" in a, false);
});

test("coming back works even while the store still shows no record", async () => {
  for (const s of [yearSession({ metadata: MINE }), yearSession({ metadata: MINE, mode: "subscription", payment_intent: null, subscription: subscription({ metadata: MINE }) })]) {
    const env = fakeEnv(); env.USAGE.get = async () => null;
    const { r, to } = await go("/api/support/return?session_id=cs_1&next=/", { env, f: fakeStripe({ "GET checkout/sessions/cs_1": s }), cookie: await login() });
    assert.equal(to.searchParams.get("support"), "thanks");
    assert.ok(r.headers.get("set-cookie"));
  }
});

test("checking for support after signing in comes back with the question", async () => {
  assert.equal((await go("/api/support/check?next=/guide", { cookie: await login() })).to.href, O + "/guide?support=check");
  assert.equal((await go("/api/support/check?next=/guide")).to.href, O + "/guide?support=check");
});

test("deleting straight after paying stops every monthly payment, even with no record yet", async () => {
  const env = fakeEnv();
  const f = fakeStripe({ ...subs(subscription({ metadata: MINE }), subscription({ id: "sub_2", metadata: MINE }), subscription({ id: "sub_other", metadata: {} })),
    "DELETE subscriptions/sub_1": {}, "DELETE subscriptions/sub_2": {} });
  assert.equal((await del(env, f)).status, 200);
  assert.deepEqual(keys(f).filter((k) => k.startsWith("DELETE")), ["DELETE subscriptions/sub_1", "DELETE subscriptions/sub_2"]);
  assert.equal(f.calls[0].form.get("email"), EMAIL);
});

test("without Stripe settings an ordinary account can be deleted, but not one with a monthly payment", async () => {
  const env = fakeEnv({ STRIPE_SECRET_KEY: undefined });
  assert.equal((await del(env, fakeStripe({}))).status, 200);
  await applySubscription(env, subscription({ metadata: MINE }));
  assert.equal((await del(env, fakeStripe({}))).status, 502);
});

test("someone still paying monthly is not charged again after a missed message", async () => {
  for (const known of [true, false]) {
    const env = fakeEnv();
    if (known) await applySubscription(env, subscription({ metadata: MINE, items: { data: [{ current_period_end: NOW - 999999 }] } }));
    const f = fakeStripe({ ...CHECKOUT, ...subs(subscription({ metadata: MINE })) });
    const { to } = await go("/api/support/start?plan=month&next=/", { env, f, cookie: await login() });
    assert.equal(to.searchParams.get("support"), "already");
    assert.equal(keys(f).includes("POST checkout/sessions"), false);
    assert.equal((await account(env, await login())).supporter, true);
  }
});

test("a confirmed payment is thanked even if it can't be stored yet", async () => {
  const env = fakeEnv(), s = yearSession({ metadata: MINE }), f = fakeStripe({ "GET checkout/sessions/cs_1": s });
  env.USAGE.put = async () => { throw new Error("KV PUT failed: 429"); };
  const { r, to } = await go("/api/support/return?session_id=cs_1&next=/", { env, f, cookie: await login() });
  assert.equal(to.searchParams.get("support"), "thanks");
  assert.equal((await account(env, (await login()) + "; " + r.headers.get("set-cookie").split(";")[0])).supporter, true);
});

test("nothing is written when nothing has changed", async () => {
  const env = fakeEnv(); let n = 0; const put = env.USAGE.put;
  env.USAGE.put = async (...a) => { n++; return put(...a); };
  for (let i = 0; i < 3; i++) await applySubscription(env, subscription({ metadata: MINE }));
  assert.equal(n, 1);
});
