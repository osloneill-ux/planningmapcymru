// Draws blog/images/<slug>.png (1200x630) from the JSON made by images.py. Needs Playwright.
import fs from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const data = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const dir = new URL("./images/", import.meta.url); fs.mkdirSync(dir, { recursive: true });
const browser = await chromium.launch(), page = await browser.newPage();
await page.evaluate((b) => { window.base = b; }, data.base);
for (const p of data.posts) {
  const url = await page.evaluate((p) => {
    const W = 1200, H = 630, c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"), hit = new Set(p.hits), k = 1 / Math.cos(52.4 * Math.PI / 180);
    let box = [-5.35, 51.37, -2.65, 53.43];
    if (p.place) { const [la, lo, r] = p.place; box = [lo - r * 1.6, la - r * .5, lo + r * 1.6, la + r * .5]; }
    else if (p.zoom) {
      const q = (a, f) => a.sort((x, y) => x - y)[Math.floor(f * (a.length - 1))];
      const xs = p.hits.map((i) => base[i][0]), ys = p.hits.map((i) => base[i][1]);
      box = [q(xs, .005), q(ys, .005), q(xs, .995), q(ys, .995)];
    }
    const s = Math.min((W - 80) / (box[2] - box[0]), (H - 56) / ((box[3] - box[1]) * k));
    const X = (lo) => W / 2 + (lo - (box[0] + box[2]) / 2) * s, Y = (la) => H / 2 - (la - (box[1] + box[3]) / 2) * s * k;
    g.fillStyle = "#22303a"; g.fillRect(0, 0, W, H);
    const dot = (i, r) => { const x = X(base[i][0]), y = Y(base[i][1]); if (x < -9 || x > W + 9 || y < -9 || y > H + 9) return; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    const near = p.zoom || p.place, few = p.hits.length < 700;
    g.fillStyle = near ? "#5b6f7c" : "#4b5f6c"; for (let i = 0; i < base.length; i++) if (!hit.has(i)) dot(i, near ? 2.6 : 1.3);
    g.fillStyle = "#ffd43b"; g.globalAlpha = few && !near ? .95 : .75; for (const i of p.hits) dot(i, p.place ? 5 : p.zoom ? 3.4 : few ? 3.2 : p.hits.length > 6000 ? 1.4 : 2.2);
    return c.toDataURL("image/png");
  }, p);
  fs.writeFileSync(new URL(p.slug + ".png", dir), Buffer.from(url.split(",")[1], "base64"));
}
await browser.close(); console.log(data.posts.length + " pictures");
