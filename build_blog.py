"""Build the blog: site/blog.html, site/blog/<slug>.html, site/blog/feed.xml and site/sitemap-blog.xml.

  python build_blog.py              rebuild the posts already published
  python build_blog.py --publish    publish what is due, then rebuild
                                    (the first run ever publishes 6 posts, each later run 1)

Posts are blog/posts/NN-<slug>.md and go out in number order. blog/published.json records when each one
went out. .github/workflows/blog.yml runs --publish twice a day, so two posts appear daily until none
are left. At most PER_DAY go out in one day after the launch, even if the job is run by hand.

{like.this} in a post is a figure from blog/stats.json, so numbers are never typed by hand.
Pictures are blog/images/<slug>.png, made by blog/images.mjs. Plain Python, no libraries.
"""

import argparse
import html
import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

import build_pages as bp
import wales

ROOT = Path(__file__).resolve().parent
SRC, SITE = ROOT / "blog", ROOT / "site"
LAUNCH, PER_DAY = 6, 2
GEN = '<meta name="generator" content="build_blog.py">'
# The address of the Lle Architects website. While it is empty the name is plain text, not a link.
LLE_URL = ""
# Shown on every post that names Lle Architects, and on the blog's front page. Keep it: readers have to be
# able to see the connection when a site recommends a business it is linked to.
DISCLOSURE = "Lle Architects and Planning Map Cymru are connected: some of the same people run both."

NAMES = {"ext": "Extension", "single": "Single-storey extension", "two": "Two-storey work", "loft": "Loft or dormer",
         "porch": "Porch", "conservatory": "Conservatory", "garage": "Garage", "annexe": "Annexe", "garden": "Garden room",
         "barn": "Barn conversion", "holiday": "Holiday accommodation", "solar": "Solar panels", "heatpump": "Heat pump",
         "windows": "Replacing windows", "hmo": "HMO", "house": "New home", "replacement": "Replacement home",
         "retro": "Retrospective", "vary": "Varying a condition", "nma": "Non-material amendment",
         "discharge": "Discharging conditions", "farm": "Farm building or land", "balcony": "Balcony", "access": "New access",
         "cou": "Change of use", "shopfront": "Shopfront", "fence": "Fence or wall", "lawful": "Lawful certificate",
         "all": "All applications"}
TYPES = {"Conditions": "Conditions", "Trees": "Trees", "Heritage": "Heritage", "Full": "Full", "Amendment": "Amendments",
         "Outline": "Outline", "Advertising": "Adverts", "Telecoms": "Telecoms", "Other": "Other"}
e = bp.e


def area_name(slug):
    return wales.BY_SLUG[slug]["en"]


def figure(stats, path):
    v = stats
    for k in path.split("."):
        v = v[int(k)] if isinstance(v, list) else v[k]
    if v is None:
        raise ValueError(f"no figure for {path}")
    return f"{v:,}" if isinstance(v, int) else str(v)


def fill(text, stats):
    return re.sub(r"\{([a-z][\w.-]*)\}", lambda m: figure(stats, m.group(1)), text)


def read_post(path, stats):
    m = re.match(r"---\n(.*?)\n---\n(.*)", path.read_text(encoding="utf-8"), re.S)
    meta = dict(line.split(": ", 1) for line in m.group(1).splitlines())
    for k in ("title", "desc"):
        meta[k] = fill(meta[k], stats)
    meta["body"] = fill(m.group(2), stats)
    meta["lle"] = "Lle Architects" in meta["body"]
    meta["words"] = len(re.sub(r"\[\[chart\]\]|\]\(.*?\)", " ", meta["body"]).split())
    return meta


# ---- charts: plain HTML bars, so they are readable on a phone and by a screen reader ----

def chart_rows(spec, s):
    kind, _, arg = spec.partition(" ")
    pct = lambda items: ([(n, v, f"{v}%") for n, v in items if v is not None], 100)
    num = lambda items, unit="": ([(n, v, f"{v:,}{unit}") for n, v in items if v is not None], None)
    get = lambda k: s["all"] if k == "all" else s["type"][k[5:]] if k.startswith("type:") else s["topic"][k]
    name = lambda k: TYPES[k[5:]] if k.startswith("type:") else NAMES[k]
    order = lambda r: sorted(r, key=lambda x: -(x[1] or 0))
    if kind in ("rate", "refrate"):
        return pct(order([(name(k), get(k)[kind]) for k in arg.split(",")]))
    if kind == "days":
        return num(order([(name(k), get(k)["days"]) for k in arg.split(",")]), " days")
    if kind == "areas":
        return num([(area_name(a), n) for a, n in s["topic"][arg]["areas"]])
    if kind == "typeareas":
        return num(order([(x["name"], x["types"].get(arg, 0)) for x in s["area"].values()])[:6])
    if kind == "wdareas":
        return num(order([(x["name"], x["wd"]) for x in s["area"].values()])[:6])
    if kind == "years":
        return num(list((s["yearx"] if arg == "all" else s["topic"][arg]["year"]).items()))
    if kind == "types":
        return num(order([(TYPES[t], x["n"]) for t, x in s["type"].items()]))
    if kind == "months":
        return num([(bp.MONTHS[int(m) - 1], n) for m, n in s["month"].items()])
    if kind == "arearate":
        a, keys = arg.split(":")
        return pct(order([(NAMES[k], s["area"][a]["topics"][k]["rate"]) for k in keys.split(",")]))
    if kind == "authrate":
        return pct(order([(s["area"][a]["name"], s["area"][a]["rate"]) for a in arg.split(",")]))
    if kind == "areatowns":
        return num([(t, n) for t, n in s["area"][arg]["towns"]])
    if kind == "towns":
        return num(order([(t.title(), s["town"][t]["n"]) for t in arg.split(",")]))
    raise ValueError(spec)


def chart(meta, stats):
    spec, caption = meta["chart"].split(" | ")
    rows, top = chart_rows(spec, stats)
    top = top or max(v for _, v, _ in rows)
    body = "".join(f'<tr><th scope="row">{e(n)}</th><td><span class="bar-track"><span class="bar-fill" style="width:{100 * v / top:.1f}%"></span></span>'
                   f'<span class="bar-val">{e(t)}</span></td></tr>' for n, v, t in rows)
    return f'<table class="bars"><caption>{e(caption)}</caption><tbody>{body}</tbody></table>\n'


# ---- the small part of Markdown the posts use ----

def inline(s):
    s = e(s)
    s = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", lambda m: f'<a href="{m.group(2)}"' + (' rel="noopener"' if m.group(2).startswith("http") else "") + f">{m.group(1)}</a>", s)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    if LLE_URL:
        s = s.replace("Lle Architects", f'<a href="{e(LLE_URL)}">Lle Architects</a>', 1)
    return s


def markdown(text, chart_html):
    out = []
    for block in re.split(r"\n\s*\n", text.strip()):
        lines = block.strip().splitlines()
        if block.strip() == "[[chart]]":
            out.append(chart_html)
        elif lines[0].startswith("## "):
            out.append(f"<h2>{inline(lines[0][3:])}</h2>\n")
        elif all(x.startswith("- ") for x in lines):
            out.append("<ul>" + "".join(f"<li>{inline(x[2:])}</li>" for x in lines) + "</ul>\n")
        else:
            out.append(f"<p>{inline(' '.join(lines))}</p>\n")
    return "".join(out)


# ---- pages ----

def head(key, title, desc, ld, image=None, article=None):
    """The header of the other pages, for a page in English only."""
    h = bp.head("en", key, title, desc, ld, noindex=True)
    swaps = [(bp.GEN, GEN),
             ('<meta name="robots" content="noindex,follow">\n',
              f'<link rel="canonical" href="{bp.BASE}/{key}">\n<link rel="alternate" type="application/atom+xml" title="Planning Map Cymru blog" href="/blog/feed.xml">\n'),
             (f'<a class="lang" href="/cy/{key}" lang="cy" hreflang="cy">Cymraeg</a>', '<a href="/blog">Blog</a><a class="lang" href="/?lang=cy" lang="cy" hreflang="cy">Cymraeg</a>'),
             ('<meta property="og:locale:alternate" content="cy_GB">', "")]
    if image:
        swaps.append((f'content="{bp.BASE}/share.jpg"', f'content="{bp.BASE}{image}"'))
    if article:
        swaps.append(('<meta property="og:type" content="website">', f'<meta property="og:type" content="article"><meta property="article:published_time" content="{article}">'))
    for a, b in swaps:
        if a not in h:
            raise ValueError(f"build_pages.head has changed; build_blog.py expected {a}")
        h = h.replace(a, b)
    return h


def alt_text(meta):
    kind, _, arg = meta["map"].partition(" ")
    what = {"all": "all planning applications", "topic": "applications of this kind", "type": "applications of this type",
            "state": "applications with this outcome", "area": "applications to this authority", "areas": "applications in the three national parks",
            "place": "applications in this area"}[kind]
    return f"Dot map of {'Wales' if kind != 'place' else 'the area'}, with {what} received in 2025 shown in yellow"


def post_page(meta, stats, when, more):
    key = "blog/" + meta["slug"]
    url, img = f"{bp.BASE}/{key}", f"/blog/img/{meta['slug']}.png"
    nav, crumbs = bp.crumbs("en", [("Blog", "/blog"), (meta["title"], "/" + key)])
    ld = bp.graph({"@type": "BlogPosting", "@id": url, "url": url, "headline": meta["title"], "description": meta["desc"],
                   "image": bp.BASE + img, "datePublished": when, "dateModified": when, "inLanguage": "en", "wordCount": meta["words"],
                   "author": {"@id": bp.ORG["@id"]}, "publisher": {"@id": bp.ORG["@id"]}, "isPartOf": bp.SITE_REF, "breadcrumb": crumbs})
    links = "".join(f'<li><a href="/blog/{m["slug"]}">{e(m["title"])}</a></li>' for m in more)
    return (head(key, f"{meta['title']} | Planning Map Cymru", meta["desc"], ld, img, when) + nav
            + f'<article class="post"><h1>{e(meta["title"])}</h1>\n<p class="muted"><time datetime="{when}">{bp.fmt_day(when, "en")}</time></p>\n'
            + f'<img class="post-img" src="{img}" width="1200" height="630" alt="{e(alt_text(meta))}">\n'
            + markdown(meta["body"], chart(meta, stats)) + "</article>\n"
            + '<p class="muted post-note"><b>About the figures.</b> They cover applications received in 2025 unless we say otherwise, taken from PlanIt on '
            + f'{bp.fmt_day(stats["asof"], "en")}. Approval rates leave out withdrawn and undecided applications. Project types are found by words in the '
            + "description, so treat those counts as a good guide. Waiting times are the middle value, for decided applications with dates. "
            + "This is general information, not advice on your project."
            + (f" {e(DISCLOSURE)}" if meta["lle"] else "") + "</p>\n"
            + (f'<h2>More from the blog</h2>\n<ul>{links}</ul>\n' if links else "") + bp.foot("en", support=False))


def index_page(posts):
    desc = "What the planning register says about building in Wales: approval rates, waiting times and advice by project type and by area."
    nav, crumbs = bp.crumbs("en", [("Blog", "/blog")])
    url = bp.BASE + "/blog"
    ld = bp.graph({"@type": "Blog", "@id": url, "url": url, "name": "Planning Map Cymru blog", "description": desc, "inLanguage": "en",
                   "publisher": {"@id": bp.ORG["@id"]}, "isPartOf": bp.SITE_REF, "breadcrumb": crumbs})
    items = "".join(f'<li><a href="/blog/{m["slug"]}"><img src="/blog/img/{m["slug"]}.png" width="1200" height="630" alt="" loading="lazy">'
                    f'<b>{e(m["title"])}</b></a><p class="muted">{bp.fmt_day(w[:10], "en")}</p></li>\n' for m, w in posts)
    return (head("blog", "Planning in Wales: the data blog | Planning Map Cymru", desc, ld) + nav
            + f'<h1>Planning in Wales, by the numbers</h1>\n<p class="lede">{e(desc)}</p>\n<ul class="posts">{items}</ul>\n'
            + f'<p class="muted">{e(DISCLOSURE)} Posts that mention the practice say so.</p>\n' + bp.foot("en", support=False))


def feed(posts):
    items = "".join(f'<entry><title>{e(m["title"])}</title><link href="{bp.BASE}/blog/{m["slug"]}"/><id>{bp.BASE}/blog/{m["slug"]}</id>'
                    f'<updated>{w}</updated><summary>{e(m["desc"])}</summary></entry>\n' for m, w in posts[:20])
    return ('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title>Planning Map Cymru blog</title>'
            f'<link href="{bp.BASE}/blog"/><link rel="self" href="{bp.BASE}/blog/feed.xml"/><id>{bp.BASE}/blog</id><updated>{posts[0][1]}</updated>'
            f'<author><name>Planning Map Cymru</name></author>\n{items}</feed>\n')


def due(order, done, now):
    """The slugs to publish on this run."""
    left = [s for s in order if s not in done]
    if not done:
        return left[:LAUNCH]
    today = sum(1 for w in done.values() if w[:10] == now[:10])
    return left[:1] if today < PER_DAY else []


def main(publish=False, src=SRC, site=SITE, now=None):
    src, site = Path(src), Path(site)
    now = now or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    stats = json.loads((src / "stats.json").read_text(encoding="utf-8"))
    metas = {m["slug"]: m for m in (read_post(p, stats) for p in sorted((src / "posts").glob("*.md")))}
    record = src / "published.json"
    done = json.loads(record.read_text(encoding="utf-8")) if record.exists() else {}
    new = due(list(metas), done, now) if publish else []
    done.update({s: now for s in new})
    # Newest first; posts that went out together keep their number order.
    live = sorted(((metas[s], done[s]) for s in metas if s in done), key=lambda x: x[1], reverse=True)
    if live:
        out = site / "blog"
        if out.exists():
            shutil.rmtree(out)
        (out / "img").mkdir(parents=True)
        for i, (m, when) in enumerate(live):
            more = [x for x, _ in (live[i + 1:] + live[:i])[:3]]
            (out / f"{m['slug']}.html").write_text(post_page(m, stats, when[:10], more), encoding="utf-8")
            shutil.copyfile(src / "images" / f"{m['slug']}.png", out / "img" / f"{m['slug']}.png")
        (site / "blog.html").write_text(index_page(live), encoding="utf-8")
        (out / "feed.xml").write_text(feed(live), encoding="utf-8")
        entries = [(bp.BASE + "/blog", live[0][1][:10], {})] + [(f"{bp.BASE}/blog/{m['slug']}", w[:10], {}) for m, w in live]
        (site / "sitemap-blog.xml").write_text(bp.urlset(entries), encoding="utf-8")
        record.write_text(json.dumps(done, indent=1) + "\n", encoding="utf-8")
    print(f"build_blog: {len(new)} new, {len(live)} live, {len(metas) - len(live)} waiting")
    return new


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--publish", action="store_true")
    main(p.parse_args().publish)
