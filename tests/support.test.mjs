import { test } from "node:test";
import assert from "node:assert/strict";

await import("../site/support.js");
const { counter } = globalThis.Support;

const DAY = 864e5;
const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, m };
};
const viewed = (n, now) => {
  const s = fakeStorage(), c = counter(s, now);
  for (let i = 1; i <= n; i++) c.view("app" + i);
  return c;
};

test("the same application counts once", () => {
  const c = counter(fakeStorage());
  c.view("A"); c.view("A");
  assert.equal(c.count(), 1);
});

test("the offer is due from 15 to 29 applications", () => {
  assert.equal(viewed(14).offerDue(), false);
  assert.equal(viewed(15).offerDue(), true);
  assert.equal(viewed(29).offerDue(), true);
  assert.equal(viewed(30).offerDue(), false);
});

test("Maybe later hides the offer for 30 days", () => {
  let now = 1e12;
  const c = viewed(15, () => now);
  c.snooze();
  now += 29 * DAY; assert.equal(c.offerDue(), false);
  now += 2 * DAY; assert.equal(c.offerDue(), true);
});

test("only applications after the first 30 need support", () => {
  assert.equal(viewed(29).needsSupport("new"), false);
  const c = viewed(30);
  for (let i = 1; i <= 30; i++) assert.equal(c.needsSupport("app" + i), false);
  c.view("app31");
  assert.equal(c.needsSupport("app31"), true);
  assert.equal(c.count(), 30);
});

test("the count survives a new page", () => {
  const s = fakeStorage();
  counter(s).view("A"); counter(s).view("B");
  assert.equal(counter(s).count(), 2);
});

test("blocked or corrupted storage never walls anyone", () => {
  const boom = () => { throw new Error("blocked"); };
  const blocked = counter({ getItem: boom, setItem: boom });
  for (let i = 0; i < 40; i++) blocked.view("x" + i);
  blocked.snooze();
  assert.equal(blocked.needsSupport("new"), false);
  for (const bad of ["not json", "{}", "null", "[1,null]"]) {
    const s = fakeStorage(); s.setItem("pmc-viewed", bad);
    assert.equal(counter(s).needsSupport("new"), false);
    assert.equal(counter(s).offerDue(), false);
  }
  assert.equal(counter(null).needsSupport("new"), false);
});
