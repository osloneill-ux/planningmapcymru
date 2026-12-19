// Planning Map Cymru: one page per planning application, and pages listing a year's applications.
//
//   /<council>/applications/<reference>          e.g. /powys/applications/p-26-1497-ful
//   /cy/<council>/applications/<reference>       the same page in Welsh
//   /<council>/applications/<year>[/<town>]      a year's applications (?page=2 for more)
//   /api/app?page=<council>/applications/<ref>   one application as GeoJSON, for the map's ?app= links
//   /api/app?name=<PlanIt name>                  the same, found by PlanIt's name
//   /sitemaps/<council>-<year>.xml               one sitemap per council per year (Wales-sized data)
//
// The pages are drawn here, from small JSON files that build_pages.py writes into site/data/, instead
// of being written out as one HTML file each: Wales has hundreds of thousands of applications, and
// Cloudflare allows 20,000 files per site on the free plan. The header, footer and every word come
// from site/data/tpl.json (also written by build_pages.py), so these pages match the council pages.
// wrangler.jsonc sends only these addresses to the Worker ("run_worker_first").
//
// Each page links to the council's own page for the documents and for comments; nothing is copied.
// Closing dates keep the "estimated, check with the council" note.

const CACHE = new Map();      // parsed data files, kept while this copy of the Worker is running
const CACHE_MAX = 80;
const PER_PAGE = 100;         // applications per year page

async function asset(env, path) {
  if (CACHE.has(path)) {
    const v = CACHE.get(path);
    CACHE.delete(path); CACHE.set(path, v);     // most recently used goes to the end
    return v;
  }
  const r = await env.ASSETS.fetch(new Request("https://assets.local" + path));
  const v = r.ok ? await r.json() : null;
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(path, v);
  return v;
}

export function slugify(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// 32-bit FNV-1a of the UTF-8 bytes; build_pages.py has the same function (fnv).
export function fnv(s) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h >>> 0;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c]);
const pathFor = (key, lang) => (lang === "cy" ? "/cy/" : "/") + key;
const ORG = { "@type": "Organization", "@id": "https://planninghelp.cymru/#organization", name: "Planning Help", url: "https://planninghelp.cymru/" };

function day(d, lang, tpl) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || "");
  return m ? `${+m[3]} ${tpl.months[lang][+m[2] - 1]} ${m[1]}` : (d || "");
}

function townLabel(town, lang, tpl) {
  const cy = tpl.town_cy[town];
  if (!cy) return town;
  return lang === "cy" ? `${cy} (${town})` : `${town} (${cy})`;
}

function nApps(n, lang) {
  if (lang === "cy") return n === 1 ? `${n} cais` : `${n} o geisiadau`;
  return n === 1 ? `${n} application` : `${n} applications`;
}

function page(tpl, lang, { key, title, desc, ld, body, noindex = false, status = 200 }) {
  let top = tpl[lang].top
    .replaceAll("%%KEY%%", esc(key)).replaceAll("%%TITLE%%", esc(title)).replaceAll("%%DESC%%", esc(desc))
    .replace("%%ROBOTS%%", noindex ? '<meta name="robots" content="noindex,follow">\n' : "")
    .replace("%%LD%%", JSON.stringify({ "@context": "https://schema.org", "@graph": [ORG, ...ld] }).replace(/<\//g, "<\\/"));
  if (noindex) top = top.replace(/<link rel="(canonical|alternate)"[^>]*>\n/g, "");
  return new Response(top + body + tpl[lang].foot, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? "public, max-age=3600" : "no-store" },
  });
}

function crumbs(tpl, lang, trail) {
  const items = [[tpl[lang].t.brand, "/" + (lang === "cy" ? "?lang=cy" : "")], ...trail];
  const nav = items.slice(0, -1).map(([n, p]) => `<a href="${esc(p)}">${esc(n)}</a>`).join(" › ")
    + ` › <span aria-current="page">${esc(items.at(-1)[0])}</span>`;
  const ld = { "@type": "BreadcrumbList", itemListElement: items.map(([n, p], i) => ({ "@type": "ListItem", position: i + 1, name: n, item: tpl.base + p })) };
  return [`<nav class="crumbs muted" aria-label="${esc(tpl[lang].t.crumbs)}">${nav}</nav>\n`, ld];
}

const stc = (st) => ["Undecided", "Permitted", "Rejected", "Withdrawn"].includes(st) ? st : "Other";
const isUrl = (u) => /^https?:\/\//i.test(u || "");
const todayIso = () => new Date().toISOString().slice(0, 10);
const isOpen = (r, today) => r.st === "Undecided" && r.cl && r.cl >= today;
const km = (a, b) => { const R = 6371, d = Math.PI / 180, x = Math.sin((b.la - a.la) * d / 2) ** 2 + Math.cos(a.la * d) * Math.cos(b.la * d) * Math.sin((b.lo - a.lo) * d / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };

async function findApp(env, council, slug) {
  const meta = await asset(env, `/data/meta/${council}.json`);
  if (!meta || !slug) return null;
  const idx = await asset(env, `/data/idx/${council}/${fnv(slug) % meta.n_idx}.json`);
  const q = idx && idx[slug];
  if (!q) return null;
  const shard = await asset(env, `/data/apps/${council}/${q}.json`);
  const rec = shard && shard.find((r) => r.s === slug);
  if (!rec) return null;
  // A quiet month has few other applications to suggest, so the month before is read as well.
  let more = null;
  const m = /^(\d{4})-(\d{2})$/.exec(q);
  if (shard.length < 40 && m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 2, 1)), p = d.toISOString().slice(0, 7);
    more = await asset(env, `/data/apps/${council}/${p}.json`);
  }
  return { rec, shard, meta, more };
}

function notFound(tpl, lang, key) {
  const t = tpl[lang].t;
  return page(tpl, lang, {
    key, title: `${t.notfound} | ${t.brand}`, desc: t.notfoundp, ld: [], noindex: true, status: 404,
    body: `<h1>${esc(t.notfound)}</h1>\n<p class="lede">${esc(t.notfoundp)}</p>\n<p><a class="btn alt" href="${pathFor("councils", lang)}">${esc(t.allc)}</a></p>\n`,
  });
}

function townLink(council, meta, rec, lang) {
  const ts = slugify(rec.t);
  if (!ts) return null;
  if (meta.towns.includes(ts)) return pathFor(`${council}/${ts}`, lang);
  return rec.sd ? pathFor(`${council}/applications/${rec.sd.slice(0, 4)}/${ts}`, lang) : null;
}

// "Lodge a planning objection" is shown once the letter is on sale (same test as the map's card).
let OBJ = { at: 0, on: false };
async function objectionOn(env) {
  if (Date.now() - OBJ.at < 300000) return OBJ.on;
  OBJ.at = Date.now();
  try {
    const r = await fetch("https://app.planninghelp.cymru/api/products", { signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    OBJ.on = (j.products || []).some((x) => x.id === "objection" && x.payReady);
  } catch { /* keep the last answer */ }
  return OBJ.on;
}
function objectUrl(rec, a) {
  const q = new URLSearchParams({ ref: rec.r || "", council: a.planit || a.en || "", address: (rec.a || rec.t || "").slice(0, 300), desc: (rec.d || "").slice(0, 600) });
  if (isUrl(rec.u)) q.set("url", rec.u);
  return "https://objection.planninghelp.cymru/?" + q;
}

function appPage(tpl, lang, council, found, objectOn) {
  const { rec, meta } = found, t = tpl[lang].t, a = tpl.auth[council];
  const shard = found.shard.concat(found.more || []);
  const auth = lang === "cy" ? a.cy : a.en, today = todayIso(), open = isOpen(rec, today);
  const key = `${council}/applications/${rec.s}`, url = tpl.base + pathFor(key, lang);
  const town = rec.t ? townLabel(rec.t, lang, tpl) : "";
  const short = rec.d.length > 70 ? rec.d.slice(0, 68).replace(/\s+\S*$/, "") + "…" : rec.d;
  const title = `${rec.r}: ${short || t.kicker1} – ${town ? town + ", " : ""}${auth} | ${t.brand}`;
  const st = t.st[rec.st] || t.st.Other, recv = day(rec.sd, lang, tpl);
  let d140 = rec.d.length > 140 ? rec.d.slice(0, 138).replace(/\s+\S*$/, "") + "…" : rec.d;
  if (d140 && !/[.!?…]$/.test(d140)) d140 += ".";
  const desc = lang === "cy"
    ? `Cais cynllunio ${rec.r}${town ? " yn ardal " + town : ""}, ${auth} (${st}): ${d140} Derbyniwyd ${recv}. Dyddiadau, statws a dolen i wefan y cyngor.`
    : `Planning application ${rec.r}${town ? " in " + town : ""}, ${auth} (${st}): ${d140} Received ${recv}. Dates, status and a link to the council's website.`;
  const trail = [[t.councils, pathFor("councils", lang)], [auth, pathFor(council, lang)]];
  const tl = townLink(council, meta, rec, lang);
  if (town && tl) trail.push([town, tl]);
  trail.push([rec.r, pathFor(key, lang)]);
  const [nav, bc] = crumbs(tpl, lang, trail);
  const ld = [{ "@type": "WebPage", "@id": url, url, name: title, description: desc, inLanguage: lang,
    isPartOf: { "@id": tpl.base + "/#website" }, publisher: { "@id": ORG["@id"] }, breadcrumb: bc,
    ...(rec.ld ? { dateModified: rec.ld } : {}) }];
  const rows = [[t.ref, esc(rec.r)], [t.status, esc(st)], [t.type, esc(t.types[rec.ty] || t.types.Other)], [t.council, esc(lang === "cy" ? a.official_cy : a.official_en)]];
  if (town) rows.push([t.town, tl ? `<a href="${esc(tl)}">${esc(town)}</a>` : esc(town)]);
  rows.push([t.recv, esc(recv)]);
  if (rec.dd) rows.push([t.decided, esc(day(rec.dd, lang, tpl))]);
  if (rec.cl) rows.push([open ? t.close : t.closed, `<b>${esc(day(rec.cl, lang, tpl))}</b>${rec.ce ? `<br>${esc(t.est)}` : ""}`]);
  const tags = (open ? `<span class="tag notice">${esc(t.open)}</span> ` : "") + `<span class="tag st-${stc(rec.st)}">${esc(st)}</span>`;
  const q = lang === "cy" ? "&lang=cy" : "";
  const acts = [];
  if (isUrl(rec.u)) acts.push(`<a class="btn" data-council-link="${esc(key)}" href="${esc(rec.u)}" rel="noopener" target="_blank">${esc(t.docs)}</a>`);
  if (objectOn && rec.st === "Undecided") acts.push(`<a class="btn alt" href="${esc(objectUrl(rec, a))}">${esc(t.object)}</a>`);
  if (rec.la != null) acts.push(`<a class="btn alt" href="/?app=${encodeURIComponent(key)}${q}">${esc(t.onmap)}</a>`);
  // Other applications: the same town first, then the nearest, from the same month's file.
  const others = shard.filter((r) => r.s !== rec.s);
  let near = rec.t ? others.filter((r) => r.t === rec.t) : [];
  if (near.length < 8 && rec.la != null) {
    const seen = new Set(near.map((r) => r.s));
    near = near.concat(others.filter((r) => r.la != null && !seen.has(r.s)).sort((x, y) => km(rec, x) - km(rec, y)).slice(0, 8 - near.length));
  }
  near = near.slice(0, 8);
  const list = near.map((r) => `<li><a href="${pathFor(`${council}/applications/${r.s}`, lang)}">${esc(r.d || r.r)}</a> <span class="muted">${esc(r.r)} · ${esc(day(r.sd, lang, tpl))} · ${esc(t.st[r.st] || t.st.Other)}${r.t && r.t !== rec.t ? " · " + esc(r.t) : ""}</span></li>`).join("");
  const body = `${nav}<p class="kicker-line muted">${esc(t.kicker1)} · ${esc(lang === "cy" ? a.official_cy : a.official_en)}</p>
<article class="app-page" data-app="${esc(key)}"><h1>${esc(rec.d || rec.r)}</h1>
<p class="where lede">${esc(rec.a || rec.t || rec.pc)}</p>
<p class="tags">${tags}</p>
<dl class="facts">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
<p class="acts">${acts.join(" ")}</p>
${objectOn && rec.st === "Undecided" ? `<p class="muted">${esc(t.objnote)}</p>\n` : ""}${rec.la == null ? `<p class="callout">${esc(t.noloc)}</p>\n` : ""}${rec.src != null ? `<p class="muted source">${esc(t.source.replace("{date}", day(rec.src, lang, tpl)))}</p>\n` : ""}${meta.stale ? `<p class="callout">${esc((meta.reg_latest ? t.regh.replace("{collected}", day(meta.reg_collected, lang, tpl)).replace("{latest}", day(meta.reg_latest, lang, tpl)) : t.staleh).replace("{council}", lang === "cy" ? a.soft_cy : a.official_en).replace("{date}", day(meta.max_date, lang, tpl)))}</p>\n` : ""}<p class="muted">${esc(t.how)}</p>
</article>
${near.length ? `<h2>${esc(rec.t && near.every((r) => r.t === rec.t) ? t.intown.replace("{town}", town) : t.nearby)}</h2>\n<ul class="near">${list}</ul>\n` : ""}<p>${tl ? `<a href="${esc(tl)}">${esc(town)}</a> · ` : ""}<a href="${pathFor(council, lang)}">${esc(lang === "cy" ? "Pob cais cynllunio " + a.in_cy : "All planning applications in " + a.en)}</a></p>
<script src="/support.js" defer></script>
`;
  return page(tpl, lang, { key, title, desc, ld, body });
}

async function yearPage(env, tpl, lang, council, year, townSlug, pageNo) {
  const t = tpl[lang].t, a = tpl.auth[council], auth = lang === "cy" ? a.cy : a.en;
  const meta = await asset(env, `/data/meta/${council}.json`);
  const rows = meta && meta.years[year] ? await asset(env, `/data/years/${council}/${year}.json`) : null;
  const baseKey = `${council}/applications/${year}` + (townSlug ? `/${townSlug}` : "");
  if (!rows) return notFound(tpl, lang, baseKey);
  const mine = townSlug ? rows.filter((r) => r[4] === townSlug) : rows;
  const pages = Math.max(1, Math.ceil(mine.length / PER_PAGE));
  if (!mine.length || pageNo < 1 || pageNo > pages) return notFound(tpl, lang, baseKey);
  const town = townSlug ? townLabel(mine[0][3], lang, tpl) : "";
  const key = baseKey + (pageNo > 1 ? `?page=${pageNo}` : "");
  const place = town ? `${town}, ${auth}` : auth;
  const h1 = lang === "cy"
    ? (town ? `Ceisiadau cynllunio: ${town}, ${auth}, ${year}` : `Ceisiadau cynllunio ${a.in_cy}, ${year}`)
    : `Planning applications in ${place}, ${year}`;
  const title = `${h1}${pages > 1 ? " (" + t.page_n.replace("{n}", pageNo).replace("{of}", pages) + ")" : ""} | ${t.brand}`;
  const desc = lang === "cy"
    ? `${nApps(mine.length, lang)} ${town ? "yn ardal " + town + ", " + auth : a.in_cy} a gafwyd yn ${year}, gyda dolenni i bob cais a gwefan y cyngor.`
    : `${nApps(mine.length, lang)} received in ${year} in ${place}, Wales, with links to each application and the council's website.`;
  const trail = [[t.councils, pathFor("councils", lang)], [auth, pathFor(council, lang)]];
  if (town && meta.towns.includes(townSlug)) trail.push([town, pathFor(`${council}/${townSlug}`, lang)]);
  trail.push([String(year), pathFor(baseKey, lang)]);
  const [nav, bc] = crumbs(tpl, lang, trail);
  const url = tpl.base + pathFor(key, lang);
  const ld = [{ "@type": "CollectionPage", "@id": url, url, name: title, description: desc, inLanguage: lang,
    isPartOf: { "@id": tpl.base + "/#website" }, publisher: { "@id": ORG["@id"] }, breadcrumb: bc }];
  const slice = mine.slice((pageNo - 1) * PER_PAGE, pageNo * PER_PAGE);
  const items = slice.map(([s, r, d, tn, , st, sd, ty]) => `<li class="app"><h3><a href="${pathFor(`${council}/applications/${s}`, lang)}">${esc(d || r)}</a></h3>
<p class="where">${esc(r)} · ${esc(day(sd, lang, tpl))}${tn && !townSlug ? " · " + esc(townLabel(tn, lang, tpl)) : ""} · ${esc(t.types[ty] || t.types.Other)}</p><p class="tags"><span class="tag st-${stc(st)}">${esc(t.st[st] || t.st.Other)}</span></p></li>`).join("\n");
  const link = (n) => pathFor(baseKey, lang) + (n > 1 ? `?page=${n}` : "");
  const pager = pages > 1 ? `<nav class="pager" aria-label="${esc(t.page_n.replace("{n}", pageNo).replace("{of}", pages))}">${pageNo > 1 ? `<a class="btn alt" rel="prev" href="${link(pageNo - 1)}">${esc(t.prev)}</a>` : ""}<span class="muted">${esc(t.page_n.replace("{n}", pageNo).replace("{of}", pages))}</span>${pageNo < pages ? `<a class="btn alt" rel="next" href="${link(pageNo + 1)}">${esc(t.next)}</a>` : ""}</nav>\n` : "";
  const years = Object.keys(meta.years).filter((y) => y !== "undated").sort().reverse();
  const yl = townSlug ? "" : `<h2>${esc(t.years)}</h2>\n<ul class="years">${years.map((y) => y === String(year) ? `<li><b aria-current="page">${y}</b></li>` : `<li><a href="${pathFor(`${council}/applications/${y}`, lang)}">${y}</a></li>`).join("")}</ul>\n`;
  const body = `${nav}<p class="kicker-line muted">${esc(t.kicker)} · ${esc(lang === "cy" ? a.official_cy : a.official_en)}</p>\n<h1>${esc(h1)}</h1>\n<p class="lede">${esc(nApps(mine.length, lang))}. ${esc(t.how)}</p>\n${pager}<ul class="apps">\n${items}\n</ul>\n${pager}${yl}`;
  return page(tpl, lang, { key, title, desc, ld, body });
}

function toFeature(rec, council, tpl) {
  const today = todayIso(), a = tpl.auth[council];
  return { type: "Feature", geometry: rec.la != null ? { type: "Point", coordinates: [rec.lo, rec.la] } : null,
    properties: { id: rec.id, name: rec.n, ref: rec.r, desc: rec.d, address: rec.a, town: rec.t || rec.pc, auth: a.planit,
      type: rec.ty, state: rec.st, start: rec.sd, close: rec.cl, close_estimated: !!rec.ce, open: isOpen(rec, today) ? 1 : 0,
      url: rec.u, page: `${council}/applications/${rec.s}`, old: 1 } };
}

const PAGE_RE = /^\/(?:(cy)\/)?([a-z-]+)\/applications\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?\/?$/;

// One council's applications for one year, for search engines: /sitemaps/<council>-<year>.xml
// (listed in sitemap.xml, which build_pages.py writes). Each page carries its own hreflang links.
async function yearSitemap(env, tpl, council, year) {
  const meta = await asset(env, `/data/meta/${council}.json`);
  const rows = meta && meta.years[year] ? await asset(env, `/data/years/${council}/${year}.json`) : null;
  if (!rows) return null;
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  for (const r of rows) {
    const p = `${council}/applications/${r[0]}`, lm = r[9] ? `<lastmod>${esc(r[9])}</lastmod>` : "";
    out.push(`<url><loc>${tpl.base}/${p}</loc>${lm}</url>`, `<url><loc>${tpl.base}/cy/${p}</loc>${lm}</url>`);
  }
  out.push("</urlset>\n");
  return new Response(out.join("\n"), { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
}

const SITEMAP_RE = /^\/sitemaps\/([a-z-]+)-(\d{4})\.xml$/;

// Returns a Response for the addresses above, or null for anything else. Finished pages are kept in
// Cloudflare's cache for an hour, so most visits do not need the data files read again.
export async function handlePages(request, env, url, ctx) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (!(url.pathname === "/api/app" || PAGE_RE.test(url.pathname) || SITEMAP_RE.test(url.pathname))) return null;
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(url.toString(), { method: "GET" });
  if (cache) { const hit = await cache.match(key); if (hit) return hit; }
  const res = await draw(request, env, url);
  if (res && cache && res.status === 200) {
    const put = cache.put(key, res.clone());
    if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put;
  }
  return res;
}

async function draw(request, env, url) {
  const sm = SITEMAP_RE.exec(url.pathname);
  if (sm) {
    const tpl = await asset(env, "/data/tpl.json");
    return tpl && tpl.auth[sm[1]] ? yearSitemap(env, tpl, sm[1], sm[2]) : null;
  }
  if (url.pathname === "/api/app") {
    const tpl = await asset(env, "/data/tpl.json");
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": s === 200 ? "public, max-age=3600" : "no-store" } });
    if (!tpl) return json({ error: "no_data" }, 503);
    let council, slug, name = url.searchParams.get("name");
    const pg = /^([a-z-]+)\/applications\/([a-z0-9-]+)$/.exec(url.searchParams.get("page") || "");
    if (pg) [, council, slug] = pg;
    else if (name && name.includes("/")) {
      const area = name.slice(0, name.indexOf("/"));
      council = Object.keys(tpl.auth).find((k) => tpl.auth[k].planit === area);
      slug = slugify(name.slice(area.length + 1));
    }
    if (!council || !tpl.auth[council]) return json({ error: "not_found" }, 404);
    const found = await findApp(env, council, slug);
    if (!found || (name && !pg && found.rec.n !== name)) return json({ error: "not_found" }, 404);
    return json(toFeature(found.rec, council, tpl));
  }
  const m = PAGE_RE.exec(url.pathname);
  if (!m) return null;
  const [, cy, council, what, sub] = m, lang = cy ? "cy" : "en";
  const tpl = await asset(env, "/data/tpl.json");
  if (!tpl) return new Response("Not ready", { status: 503 });
  if (!tpl.auth[council]) return notFound(tpl, lang, url.pathname.replace(/^\/(cy\/)?/, ""));
  if (/^\d{4}$/.test(what)) {
    const n = parseInt(url.searchParams.get("page") || "1", 10);
    return yearPage(env, tpl, lang, council, what, sub || null, Number.isFinite(n) ? n : 0);
  }
  if (sub) return notFound(tpl, lang, `${council}/applications/${what}`);
  const found = await findApp(env, council, what);
  if (!found) return notFound(tpl, lang, `${council}/applications/${what}`);
  return appPage(tpl, lang, council, found, await objectionOn(env));
}
