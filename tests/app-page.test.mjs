import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { handlePages } from "../worker/pages.js";

const site = new URL("../site", import.meta.url);
const env = { ASSETS: { fetch: async (r) => {
  const f = new URL("." + new URL(r.url ?? r).pathname, site + "/");
  return fs.existsSync(f) ? new Response(fs.readFileSync(f)) : new Response("", { status: 404 });
} } };

test("application pages mark their council link and load the support script, in both languages", async () => {
  globalThis.fetch = async () => Response.json({ products: [] });
  const dir = new URL("data/apps/powys/", site + "/"), file = fs.readdirSync(dir).sort().at(-1);
  const rec = JSON.parse(fs.readFileSync(new URL(file, dir))).find((r) => r.u), key = "powys/applications/" + rec.s;
  for (const path of ["/" + key, "/cy/" + key]) {
    const request = new Request("https://map.test" + path);
    const html = await (await handlePages(request, env, new URL(request.url))).text();
    assert.ok(html.includes(`<article class="app-page" data-app="${key}">`));
    assert.match(html, new RegExp(`<a class="btn" data-council-link="${key}" href="https?://`));
    assert.ok(html.includes('<script src="/support.js" defer></script>'));
  }
});
