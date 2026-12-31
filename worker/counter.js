// Counts that stay right when many requests arrive at once. KV cannot do this: requests sent together all read the same old number.
// There is one Durable Object per key, and it handles one request at a time.
export class Counter {
  constructor(state) { this.storage = state.storage; }
  async fetch(request) {
    const { max, ttl } = await request.json(), now = Date.now();
    let c = await this.storage.get("count");
    if (!c || c.until <= now) c = { n: 0, until: now + ttl * 1000 };
    if (c.n >= max) return new Response("0");
    c.n++;
    await this.storage.put("count", c);
    await this.storage.setAlarm(c.until);
    return new Response(String(c.n));
  }
  async alarm() { await this.storage.deleteAll(); }
}

// Uses up one of max goes at key within ttl seconds. Returns which go this was, or 0 if there are none left.
export async function take(env, key, max, ttl) {
  return Number(await ask(env, key, { max, ttl }));
}
async function ask(env, key, body) {
  const r = await env.COUNTERS.get(env.COUNTERS.idFromName(key)).fetch("https://counter/", { method: "POST", body: JSON.stringify(body) });
  if (!r.ok) throw new Error("Counter failed: " + r.status);
  return r.text();
}
