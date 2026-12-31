// Local test server: runs worker/index.js with site/ as its static files, roughly as Cloudflare
// does (/powys serves powys.html, /cy/ serves cy/index.html). Only for testing on your own computer:
//   node dev/serve.mjs [port] [site folder]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../worker/index.js";
import { fakeCounters } from "../tests/counters.mjs";

const port = +(process.argv[2] || 8788);
const root = path.resolve(process.argv[3] || fileURLToPath(new URL("../site", import.meta.url)));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".xml": "application/xml", ".svg": "image/svg+xml", ".png": "image/png", ".geojson": "application/geo+json", ".txt": "text/plain", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
const routes = JSON.parse(fs.readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "")).assets.run_worker_first;
const first = (p) => routes.some((r) => r.endsWith("*") ? p.startsWith(r.slice(0, -1)) : p === r);

function file(p) {
  const tries = [p, p + ".html", path.join(p, "index.html")];
  for (const f of tries) { const full = path.join(root, f); if (full.startsWith(root) && fs.existsSync(full) && fs.statSync(full).isFile()) return full; }
  return null;
}
const kv = new Map();
const env = {
  ASSETS: { fetch: async (req) => {
    const u = new URL(req.url), f = file(decodeURIComponent(u.pathname));
    if (!f) { const nf = path.join(root, "404.html"); return new Response(fs.existsSync(nf) ? fs.readFileSync(nf) : "Not found", { status: 404, headers: { "content-type": "text/html" } }); }
    return new Response(fs.readFileSync(f), { headers: { "content-type": types[path.extname(f)] || "application/octet-stream" } });
  } },
  USAGE: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } },
  COUNTERS: fakeCounters(),
  DAILY_CAP: "60", USER_DAILY_CAP: "5", ALERTS: "false",
  // Sign-in and payments can be tried against stand-in servers by setting these in the terminal.
  ...Object.fromEntries(["SESSION_SECRET", "RESEND_API_KEY", "EMAIL_FROM", "EMAIL_API_URL", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_API_URL"].filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
};
http.createServer(async (req, res) => {
  try {
    const url = "http://localhost:" + port + req.url;
    const chunks = []; for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const p = new URL(url).pathname;
    const r = first(p) ? await worker.fetch(request, env, { waitUntil() {} }) : await env.ASSETS.fetch(request);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e.stack || e)); }
}).listen(port, () => console.log("http://localhost:" + port + "  (" + root + ")"));
