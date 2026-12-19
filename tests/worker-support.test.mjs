import { test } from "node:test";
import assert from "node:assert/strict";
import { paymentsOn, stripe, getSupporter, isActive, applySession, applySubscription, verifyStripe, handleWebhook } from "../worker/support.js";
import { NOW, DAY, META, fakeEnv, fakeStripe, signature, webhook, yearSession, subscription } from "./helpers.mjs";

const inAYear = (t) => { const d = new Date(t * 1000); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.getTime() / 1000; };

test("payments are off unless every setting is there", () => {
  assert.equal(paymentsOn(fakeEnv()), true);
  for (const k of ["SESSION_SECRET", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "USAGE"]) assert.equal(paymentsOn(fakeEnv({ [k]: undefined })), false, k);
});

test("stripe sends nested form fields and throws on refusal", async () => {
  const f = fakeStripe({ "POST things": { ok: 1 } });
  await stripe(fakeEnv(), "POST", "things", { a: { b: 1 }, list: [{ c: "d" }], skip: undefined }, f);
  assert.equal(f.calls[0].form.toString(), new URLSearchParams({ "a[b]": "1", "list[0][c]": "d" }).toString());
  assert.equal(f.calls[0].headers["stripe-version"], "2026-12-16.endive");
  assert.equal(f.calls[0].headers.authorization, "Bearer sk_test_x");
  await assert.rejects(stripe(fakeEnv(), "GET", "missing", {}, f));
});

test("webhook signatures", async () => {
  const good = signature("body");
  assert.equal(await verifyStripe("body", good, "whsec_x", NOW), true);
  assert.equal(await verifyStripe("body", good.replace("v1=", "v1=00,v1="), "whsec_x", NOW), true);
  assert.equal(await verifyStripe("changed", good, "whsec_x", NOW), false);
  assert.equal(await verifyStripe("body", signature("body", "wrong"), "whsec_x", NOW), false);
  assert.equal(await verifyStripe("body", signature("body", "whsec_x", NOW - 301), "whsec_x", NOW), false);
  assert.equal(await verifyStripe("body", "", "whsec_x", NOW), false);
  assert.equal(await verifyStripe("body", null, "whsec_x", NOW), false);
});

test("a paid year lasts 12 months, however often it is reported", async () => {
  const env = fakeEnv(), f = fakeStripe({ "GET checkout/sessions/cs_1": yearSession({ created: NOW - 5 * DAY }) });
  await applySession(env, yearSession(), f);
  const first = await getSupporter(env, "a1");
  await applySession(env, yearSession(), f);
  const again = await getSupporter(env, "a1");
  assert.equal(first.year_until, inAYear(NOW - 5 * DAY));
  assert.deepEqual(again, first);
  assert.equal(first.customer, "cus_1");
  assert.equal(isActive(first, NOW), true);
  assert.equal(isActive(first, first.year_until + 1), false);
  assert.equal(isActive(null, NOW), false);
});

test("an unpaid session records nothing", async () => {
  const env = fakeEnv();
  await applySession(env, yearSession(), fakeStripe({ "GET checkout/sessions/cs_1": yearSession({ payment_status: "unpaid" }) }));
  assert.equal(await getSupporter(env, "a1"), null);
});

test("a paid monthly session records its subscription", async () => {
  const env = fakeEnv(), s = yearSession({ mode: "subscription", payment_intent: null, subscription: subscription() });
  await applySession(env, s, fakeStripe({ "GET checkout/sessions/cs_1": s }));
  assert.equal((await getSupporter(env, "a1")).sub_id, "sub_1");
});

test("active and past due subscriptions last to the period end plus 2 days", async () => {
  for (const status of ["active", "past_due"]) {
    const env = fakeEnv();
    await applySubscription(env, subscription({ status }));
    assert.equal((await getSupporter(env, "a1")).sub_until, NOW + 32 * DAY);
  }
});

test("an ended subscription stops, but a paid year still counts", async () => {
  const env = fakeEnv();
  await applySubscription(env, subscription());
  await applySubscription(env, subscription({ status: "canceled", ended_at: NOW - 60 }));
  let rec = await getSupporter(env, "a1");
  assert.equal(rec.sub_until, NOW - 60);
  assert.equal(isActive(rec, NOW), false);
  await applySession(env, yearSession(), fakeStripe({ "GET checkout/sessions/cs_1": yearSession() }));
  rec = await getSupporter(env, "a1");
  assert.equal(isActive(rec, NOW), true);
});

test("the end of an old subscription does not touch a newer one", async () => {
  const env = fakeEnv();
  await applySubscription(env, subscription({ id: "sub_new" }));
  await applySubscription(env, subscription({ id: "sub_old", status: "canceled", ended_at: NOW }));
  assert.equal((await getSupporter(env, "a1")).sub_id, "sub_new");
});

test("a late message uses Stripe's current state", async () => {
  const env = fakeEnv();
  await applySubscription(env, subscription());
  const f = fakeStripe({ "GET subscriptions/sub_1": subscription({ status: "canceled", ended_at: NOW - 60 }) });
  const r = await handleWebhook(webhook("customer.subscription.updated", subscription()), env, f);
  assert.equal(r.status, 200);
  assert.equal(isActive(await getSupporter(env, "a1"), NOW), false);
});

test("a deleted account's record is not brought back when its subscription ends", async () => {
  const env = fakeEnv(), ended = subscription({ status: "canceled", ended_at: NOW });
  await handleWebhook(webhook("customer.subscription.deleted", ended), env, fakeStripe({ "GET subscriptions/sub_1": ended }));
  assert.equal(await getSupporter(env, "a1"), null);
});

test("a full refund ends the year; a partial one does not; a replayed payment does not undo it", async () => {
  const env = fakeEnv(), charge = { id: "ch_1", payment_intent: "pi_1" };
  const pi = (refunded) => ({ id: "pi_1", metadata: META, latest_charge: { id: "ch_1", refunded } });
  const paid = fakeStripe({ "GET checkout/sessions/cs_1": yearSession() });
  await handleWebhook(webhook("checkout.session.completed", yearSession()), env, paid);
  await handleWebhook(webhook("charge.refunded", charge), env, fakeStripe({ "GET payment_intents/pi_1": pi(false) }));
  assert.equal(isActive(await getSupporter(env, "a1"), NOW), true);
  await handleWebhook(webhook("charge.refunded", charge), env, fakeStripe({ "GET payment_intents/pi_1": pi(true) }));
  assert.equal((await getSupporter(env, "a1")).year_until, 0);
  await handleWebhook(webhook("checkout.session.completed", yearSession()), env, fakeStripe({ "GET checkout/sessions/cs_1": yearSession({ payment_intent: pi(true) }) }));
  assert.equal(isActive(await getSupporter(env, "a1"), NOW), false);
});

test("other products' payments are ignored", async () => {
  const env = fakeEnv(), f = fakeStripe({ "GET payment_intents/pi_9": { id: "pi_9", metadata: {}, latest_charge: { refunded: true } } });
  for (const [type, o] of [["checkout.session.completed", yearSession({ metadata: {} })], ["customer.subscription.updated", subscription({ metadata: {} })],
    ["charge.refunded", { id: "ch_9", payment_intent: "pi_9" }], ["charge.refunded", { id: "ch_8", payment_intent: null }], ["invoice.paid", {}]]) {
    assert.equal((await handleWebhook(webhook(type, o), env, f)).status, 200);
  }
  assert.equal(env.USAGE.m.size, 0);
});

test("bad signatures are refused and failures are retried", async () => {
  const env = fakeEnv();
  assert.equal((await handleWebhook(webhook("checkout.session.completed", yearSession(), "t=1,v1=00"), env, fakeStripe({}))).status, 400);
  assert.equal((await handleWebhook(webhook("checkout.session.completed", yearSession()), env, fakeStripe({}))).status, 500);
  env.USAGE.put = async () => { throw new Error("kv"); };
  assert.equal((await handleWebhook(webhook("checkout.session.completed", yearSession()), env, fakeStripe({ "GET checkout/sessions/cs_1": yearSession() }))).status, 500);
});

test("a refusal from Stripe says why, so a key missing a permission can be found", async () => {
  const f = async () => Response.json({ error: { message: "The provided key does not have the required permissions" } }, { status: 403 });
  await assert.rejects(stripe(fakeEnv({ STRIPE_SECRET_KEY: "rk_live_x" }), "GET", "customers", {}, f), /403.*required permissions/);
});
