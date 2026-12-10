// Tests for the application pages, year lists, per-year sitemaps and /api/app (worker/pages.js),
// using the data that build_pages.py wrote into site/data/. Run with:
//   node --experimental-detect-module --test test/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { handlePages, fnv, slugify } from "../worker/pages.js";

const root = path.resolve(new URL("../site", import.meta.url).pathname);
const env = { ASSETS: { fetch: async (req) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url).pathname));
  return fs.existsSync(f) ? new Response(fs.readFileSync(f)) : new Response("", { status: 404 });
} } };
const get = (p) => { const url = new URL("https://map.planninghelp.cymru" + p); return handlePages(new Request(url), env, url); };
const ld = (html) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1]);

// The first application in the newest Powys file, whatever the data holds today.
const apps = fs.readdirSync(path.join(root, "data/apps/powys")).sort();
const rec = JSON.parse(fs.readFileSync(path.join(root, "data/apps/powys", apps.filter((f) => f !== "undated.json").at(-1)), "utf8"))[0];

test("hash and slugs match build_pages.py", () => {
  assert.equal(fnv("p-26-1497-ful"), 3989172746);        // python3 -c "from build_pages import fnv; ..."
  assert.equal(fnv("cymraeg-ŵ"), 480612650);
  assert.equal(slugify("P/26/1497/FUL"), "p-26-1497-ful");
});

test("an application page in English and Welsh", async () => {
  for (const [pre, lang] of [["", "en"], ["/cy", "cy"]]) {
    const r = await get(`${pre}/powys/applications/${rec.s}`);
    assert.equal(r.status, 200);
    const h = await r.text();
    assert.match(h, new RegExp(`<html lang="${lang}"`));
    assert.match(h, new RegExp(`<link rel="canonical" href="https://map.planninghelp.cymru${pre}/powys/applications/${rec.s}">`));
    assert.match(h, /hreflang="cy"/);
    assert.match(h, /<title>[^<]*\| (Planning Map Cymru|Map Cynllunio Cymru)<\/title>/);
    const g = ld(h)["@graph"];
    assert.deepEqual(g.map((x) => x["@type"]), ["Organization", "WebPage"]);
    assert.equal(g[1].breadcrumb["@type"], "BreadcrumbList");
    if (rec.cl) assert.match(h, lang === "cy" ? /Amcangyfrif|amcangyfrif/ : /Estimated/);
    if (rec.u) assert.ok(h.includes(rec.u.replace(/&/g, "&amp;")));
  }
});

test("unknown applications are a 404 that is not indexed", async () => {
  const r = await get("/powys/applications/no-such-thing");
  assert.equal(r.status, 404);
  const h = await r.text();
  assert.match(h, /noindex/);
  assert.doesNotMatch(h, /rel="canonical"/);
  assert.equal(await get("/powys/something-else"), null);         // not ours: static files
});

test("year pages, with pages of 100", async () => {
  const y = rec.sd.slice(0, 4);
  const r = await get(`/powys/applications/${y}`);
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.ok(h.includes(`/powys/applications/${rec.s}"`));
  assert.ok((h.match(/<li class="app">/g) || []).length <= 100);
  assert.equal((await get(`/powys/applications/${y}?page=999`)).status, 404);
});

test("per-year sitemaps are valid lists of both languages", async () => {
  const y = rec.sd.slice(0, 4);
  const r = await get(`/sitemaps/powys-${y}.xml`);
  assert.equal(r.status, 200);
  const x = await r.text();
  assert.match(x, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset /);
  assert.ok(x.includes(`<loc>https://map.planninghelp.cymru/powys/applications/${rec.s}</loc>`));
  assert.ok(x.includes(`<loc>https://map.planninghelp.cymru/cy/powys/applications/${rec.s}</loc>`));
  assert.equal((x.match(/<url>/g) || []).length, (x.match(/<\/url>/g) || []).length);
  assert.equal(await get("/sitemaps/pages.xml"), null);            // a static file
});

test("/api/app finds an application by page address or PlanIt name", async () => {
  const a = await (await get(`/api/app?page=powys/applications/${rec.s}`)).json();
  assert.equal(a.properties.page, `powys/applications/${rec.s}`);
  assert.equal(a.properties.old, 1);
  const b = await (await get(`/api/app?name=${encodeURIComponent(rec.n)}`)).json();
  assert.equal(b.properties.id, rec.id);
  assert.equal((await get("/api/app?name=Powys/NOPE")).status, 404);
});
