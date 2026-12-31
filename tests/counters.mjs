// Stand-in for the COUNTERS Durable Objects. Like the real ones, each handles one request at a time.
import { Counter } from "../worker/counter.js";

export function fakeCounters() {
  const all = new Map();
  return {
    idFromName: (name) => name,
    get(name) {
      if (!all.has(name)) {
        const m = new Map();
        all.set(name, { last: Promise.resolve(), counter: new Counter({ storage: { get: async (k) => m.get(k), put: async (k, v) => void m.set(k, v), setAlarm: async () => {}, deleteAll: async () => m.clear() } }) });
      }
      const o = all.get(name);
      return { fetch: (url, init) => (o.last = o.last.then(() => o.counter.fetch(new Request(url, init)))) };
    },
  };
}
