"""Build the crawlable pages, the data files behind the application pages, and the sitemaps.

Reads planning.db (written by planit_update.py) and writes into site/:

  site/councils.html                   Wales index: every council and national park
  site/<council>.html                  one page per planning authority (noindex while it has no applications)
  site/<council>/<town>.html           one page per town or community with at least MIN_TOWN applications
                                       in the last 12 months
  site/cy/...                          the same pages in Welsh
  site/data/apps/<council>/<YYYY-MM>.json   every application, one file per council per month (per quarter before 2015)
  site/data/idx/<council>/<n>.json     which month's file each application's page address is in
  site/data/years/<council>/<year>.json     a short list of each year's applications (for the year pages)
  site/data/meta/<council>.json        council facts for the Worker (town pages, years, staleness)
  site/data/tpl.json                   page header, footer and words, so Worker pages match these pages
  site/sitemap.xml                     the sitemap, or (above SITEMAP_SPLIT addresses) a sitemap index
  site/sitemaps/*.xml                  the parts of the index: general pages, then one per council per year

There is one page per application, in English and Welsh, at
/<council>/applications/<reference> and /cy/<council>/applications/<reference>, and pages listing a
year's applications at /<council>/applications/<year> (and /<year>/<town>). Those are drawn by the
Worker (worker/pages.js) from the data files above, not written here as separate files: Wales has
hundreds of thousands of applications, and Cloudflare allows 20,000 files per site on the free plan.

Runs nightly after the export (see .github/workflows/planit.yml). Plain Python, no libraries.
Every generated HTML file carries <meta name="generator" content="build_pages.py">; the script deletes
old generated files first, so a town that drops below the threshold loses its page.

It links to the council's own page for each application and never copies documents. Comment
closing dates keep the "estimated, check with the council" note, as on the map.

Run it by hand with:  python build_pages.py            (or --db path/to/planning.db --site path/to/site)
"""

import argparse
import html
import json
import re
import shutil
import sqlite3
import subprocess
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import quote

import wales
from export_geojson import props as map_props

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
BASE = "https://map.planninghelp.cymru"
GEN = '<meta name="generator" content="build_pages.py">'
MIN_TOWN = 5        # a town or community gets its own page from this many applications in 12 months
RECENT = 20         # latest applications listed on a council page (besides those open for comment)
TOWN_MAX = 60       # most applications listed on a town page; the rest are on the year pages
SITEMAP_SPLIT = 40000   # above this many addresses, sitemap.xml becomes an index of smaller sitemaps
SHARD_TARGET = 800  # about this many entries per page-address index file
DESC_YEAR = 120     # characters of description kept in the year lists

STATES = ["Undecided", "Permitted", "Rejected", "Withdrawn", "Other"]
MIS = ["Ionawr", "Chwefror", "Mawrth", "Ebrill", "Mai", "Mehefin", "Gorffennaf", "Awst", "Medi",
       "Hydref", "Tachwedd", "Rhagfyr"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
          "October", "November", "December"]

# Welsh names for some towns and communities (PlanIt gives the English name). Shown alongside it.
TOWN_CY = {
    "Welshpool": "Y Trallwng", "Newtown and Llanllwchaiarn": "Y Drenewydd a Llanllwchaearn",
    "Llandrindod Wells": "Llandrindod", "Presteigne": "Llanandras", "Knighton": "Tref-y-clawdd",
    "Churchstoke": "Yr Ystog", "Guilsfield": "Cegidfa", "Kerry": "Ceri", "Berriew": "Aberriw",
    "Hay": "Y Gelli Gandryll", "Brecon": "Aberhonddu", "Builth": "Llanfair-ym-Muallt",
    "Crickhowell": "Crucywel", "Montgomery": "Trefaldwyn",
}

# Every string on the generated pages and the Worker's application pages, in both languages.
T = {
    "en": {
        "brand": "Planning Map Cymru", "other": "Cymraeg", "skip": "Skip to content",
        "home": "Map", "councils": "Councils", "crumbs": "Breadcrumb",
        "st": {"Undecided": "Undecided", "Permitted": "Approved", "Rejected": "Refused",
               "Withdrawn": "Withdrawn", "Other": "Other"},
        "types": {"Full": "Full", "Outline": "Outline", "Conditions": "Conditions", "Heritage": "Heritage",
                  "Amendment": "Amendment", "Trees": "Trees", "Advertising": "Advert", "Telecoms": "Telecoms",
                  "Other": "Other"},
        "open": "Open for comment", "ref": "Reference", "recv": "Received", "close": "Comments close",
        "closed": "Comments closed", "decided": "Decided", "status": "Status", "council": "Council",
        "where": "Address", "town": "Town or community",
        "est": "Estimated. Check with the council.", "type": "Type",
        "view": "View on council website", "onmap": "Show on the map", "object": "Write an objection letter", "objnote": "Paid letter service from Planning Help. You send the letter yourself.",
        "objlate": "The comment period may have ended, so the council may not consider a late letter.",
        "docs": "Read the documents and comment on the council's website",
        "openh": "Open for comment now", "noopen": "None are open for comment at the moment.",
        "recent": "Latest applications", "others": "Other applications in the last 12 months",
        "townsh": "Towns and communities", "counts": "In the last 12 months",
        "total": "applications", "updated": "Updated",
        "kicker1": "Planning application",
        "how": "To read the plans and documents, or to comment, use the link to the council's website. "
               "You comment there, not on this site.",
        "credit": "Planning data from PlanIt, gathered from council registers. Pins and places can be "
                  "approximate: some locations come from the postcode.",
        "guide": "How to comment on a planning application", "map": "Open the map",
        "privacy": "Privacy", "by": "A Planning Help project",
        "allc": "All councils in Wales",
        "more": "Places with fewer than {n} applications are on the map and the council page.",
        "years": "Applications by year", "townyears": "All applications in {town} by year",
        "yearsnote": "Older applications that have been decided are listed by year, not on this page.",
        "nearby": "Other applications nearby", "intown": "Other applications in {town}",
        "noloc": "This application has no map location in PlanIt, so it is not on the map.",
        "yearh": "Planning applications in {place}, {year}", "page_n": "Page {n} of {of}",
        "prev": "Newer", "next": "Older", "none": "No applications found.",
        "staleh": "PlanIt has had no new applications from {council} since {date}, so recent ones may be missing.",
        "regh": "PlanIt has had no new applications from {council} since {date}. The newest applications here were copied from the council's own register on {collected}; the latest is from {latest}.",
        "source": "Source: council register (copied on {date}).",
        "datato": "data to {date}", "regto": "data to {date}, from the council's register",
        "eryri": "Parts of Gwynedd inside Eryri National Park are decided by the national park authority, so they are on its page.",
        "notfound": "Application not found", "notfoundp": "We could not find that application. It may have moved, or the address may be mistyped.",
        "oldnote": "Older application: it is not in the map's list, but you can see where it is.",
    },
    "cy": {
        "brand": "Map Cynllunio Cymru", "other": "English", "skip": "Neidio i'r cynnwys",
        "home": "Map", "councils": "Cynghorau", "crumbs": "Briwsion bara",
        "st": {"Undecided": "Heb benderfynu", "Permitted": "Cymeradwywyd", "Rejected": "Gwrthodwyd",
               "Withdrawn": "Tynnwyd yn ôl", "Other": "Arall"},
        "types": {"Full": "Llawn", "Outline": "Amlinellol", "Conditions": "Amodau", "Heritage": "Treftadaeth",
                  "Amendment": "Diwygiad", "Trees": "Coed", "Advertising": "Hysbyseb", "Telecoms": "Telathrebu",
                  "Other": "Arall"},
        "open": "Ar agor am sylwadau", "ref": "Cyfeirnod", "recv": "Derbyniwyd", "close": "Sylwadau'n cau",
        "closed": "Daeth y cyfnod sylwadau i ben", "decided": "Penderfynwyd", "status": "Statws", "council": "Cyngor",
        "where": "Cyfeiriad", "town": "Tref neu gymuned",
        "est": "Amcangyfrif. Gwiriwch gyda'r cyngor.", "type": "Math",
        "view": "Gweld ar wefan y cyngor", "onmap": "Dangos ar y map", "object": "Ysgrifennu llythyr gwrthwynebu", "objnote": "Gwasanaeth llythyr â thâl gan Planning Help, yn Saesneg. Chi sy'n anfon y llythyr.",
        "objlate": "Efallai fod y cyfnod sylwadau wedi dod i ben, felly mae'n bosibl na fydd y cyngor yn ystyried llythyr hwyr.",
        "docs": "Darllen y dogfennau a rhoi sylw ar wefan y cyngor",
        "openh": "Ar agor am sylwadau nawr", "noopen": "Nid oes yr un ar agor am sylwadau ar hyn o bryd.",
        "recent": "Y ceisiadau diweddaraf", "others": "Ceisiadau eraill yn y 12 mis diwethaf",
        "townsh": "Trefi a chymunedau", "counts": "Yn y 12 mis diwethaf",
        "total": "cais", "updated": "Diweddarwyd",
        "kicker1": "Cais cynllunio",
        "how": "I ddarllen y cynlluniau a'r dogfennau, neu i roi sylw, dilynwch y ddolen i wefan y cyngor. "
               "Yno rydych chi'n rhoi sylw, nid ar y wefan hon.",
        "credit": "Data cynllunio gan PlanIt, wedi'i gasglu o gofrestrau cynghorau. Gall pinnau a lleoedd "
                  "fod yn fras: daw rhai lleoliadau o'r cod post.",
        "guide": "Sut i roi sylw ar gais cynllunio", "map": "Agor y map",
        "privacy": "Preifatrwydd", "by": "Un o brosiectau Planning Help",
        "allc": "Pob cyngor yng Nghymru",
        "more": "Mae lleoedd â llai na {n} cais ar y map ac ar dudalen y cyngor.",
        "years": "Ceisiadau fesul blwyddyn", "townyears": "Pob cais yn ardal {town} fesul blwyddyn",
        "yearsnote": "Mae ceisiadau hŷn sydd wedi'u penderfynu wedi'u rhestru fesul blwyddyn, nid ar y dudalen hon.",
        "nearby": "Ceisiadau eraill gerllaw", "intown": "Ceisiadau eraill yn ardal {town}",
        "noloc": "Nid oes gan y cais hwn leoliad map yn PlanIt, felly nid yw ar y map.",
        "yearh": "Ceisiadau cynllunio {place}, {year}", "page_n": "Tudalen {n} o {of}",
        "prev": "Mwy diweddar", "next": "Hŷn", "none": "Heb ganfod ceisiadau.",
        "staleh": "Nid yw PlanIt wedi cael ceisiadau newydd gan {council} ers {date}, felly efallai fod rhai diweddar ar goll.",
        "regh": "Nid yw PlanIt wedi cael ceisiadau newydd gan {council} ers {date}. Cafodd y ceisiadau mwyaf diweddar yma eu copïo o gofrestr y cyngor ei hun ar {collected}; mae'r diweddaraf yn dyddio o {latest}.",
        "source": "Ffynhonnell: cofrestr y cyngor (copïwyd ar {date}).",
        "datato": "data hyd at {date}", "regto": "data hyd at {date}, o gofrestr y cyngor",
        "eryri": "Mae rhannau o Wynedd o fewn Parc Cenedlaethol Eryri yn cael eu penderfynu gan awdurdod y parc cenedlaethol, felly maen nhw ar ei dudalen ef.",
        "notfound": "Heb ganfod y cais", "notfoundp": "Ni allem ddod o hyd i'r cais hwnnw. Efallai ei fod wedi symud, neu fod camgymeriad yn y cyfeiriad.",
        "oldnote": "Cais hŷn: nid yw yn rhestr y map, ond gallwch weld ble mae.",
    },
}

LOGO = ('<svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" '
        'fill="#31594f"/><path d="M14 17.6h4L16.6 29a.6.6 0 0 1-1.2 0z" fill="#d7e3df"/><ellipse cx="16" cy="29.2" '
        'rx="4.6" ry="1.5" fill="none" stroke="#ffd43b" stroke-width="1.2"/><rect x="4.5" y="3.2" width="23" '
        'height="15.2" rx="2.6" fill="#ffd43b"/><rect x="8.5" y="7.3" width="15" height="2.4" rx="1.2" '
        'fill="#1d1a05"/><rect x="8.5" y="11.7" width="9.5" height="2.4" rx="1.2" fill="#1d1a05"/></svg>')

e = lambda s: html.escape(str(s or ""), quote=True)
slugify = wales.slugify


def fmt_day(d, lang):
    try:
        y, m, dd = (int(x) for x in d[:10].split("-"))
    except (ValueError, TypeError, AttributeError):
        return d or ""
    return f"{dd} {(MIS if lang == 'cy' else MONTHS)[m - 1]} {y}"


def path_for(key, lang):
    """Clean URL path for a page key such as 'councils', 'powys' or 'powys/welshpool'."""
    return ("/cy/" if lang == "cy" else "/") + key


def town_label(town, lang):
    cy = TOWN_CY.get(town)
    if not cy:
        return town
    return f"{cy} ({town})" if lang == "cy" else f"{town} ({cy})"


def n_apps(n, lang):
    if lang == "cy":
        return f"{n} cais" if n == 1 else f"{n:,} o geisiadau"
    return f"{n} application" if n == 1 else f"{n:,} applications"


def name_of(a, lang):
    return a["cy"] if lang == "cy" else a["en"]


def fnv(s):
    """32-bit FNV-1a hash of a string's UTF-8 bytes. worker/pages.js has the same function."""
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h


# ---- page parts ----

def head(lang, key, title, desc, ld, noindex=False):
    """The top of every page. With ld=None, the Worker fills %%KEY%%, %%TITLE%%, %%DESC%% and %%LD%%."""
    alt = "en" if lang == "cy" else "cy"
    links = "" if noindex else (
        f'<link rel="canonical" href="{BASE}{path_for(key, lang)}">\n'
        f'<link rel="alternate" hreflang="en" href="{BASE}{path_for(key, "en")}">\n'
        f'<link rel="alternate" hreflang="cy" href="{BASE}{path_for(key, "cy")}">\n'
        f'<link rel="alternate" hreflang="x-default" href="{BASE}{path_for(key, "en")}">\n')
    robots = '<meta name="robots" content="noindex,follow">\n' if noindex else "%%ROBOTS%%" if ld is None else ""
    ldtxt = "%%LD%%" if ld is None else json.dumps(ld, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
{GEN}
{robots}{links}<meta name="theme-color" content="#22303a">
<meta property="og:type" content="website"><meta property="og:title" content="{e(title)}"><meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{BASE}{path_for(key, lang)}"><meta property="og:locale" content="{'cy_GB' if lang == 'cy' else 'en_GB'}"><meta property="og:locale:alternate" content="{'en_GB' if lang == 'cy' else 'cy_GB'}">
<meta property="og:image" content="{BASE}/share.jpg"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:wght@400;700;800&display=swap" media="print" onload="this.media='all'">
<link rel="stylesheet" href="/style.css">
<script type="application/ld+json">{ldtxt}</script>
</head><body>
<a class="skip" href="#main">{e(T[lang]["skip"])}</a>
<header class="bar"><a class="mark" href="/{'?lang=cy' if lang == 'cy' else ''}">{LOGO}<span>{e(T[lang]["brand"])}</span></a><nav><a class="lang" href="{path_for(key, alt)}" lang="{alt}" hreflang="{alt}">{e(T[lang]["other"])}</a></nav></header>
<main class="page" id="main">
"""


def foot(lang, support=True):
    # support.js asks keen users for support; the Worker adds it to application pages itself.
    # closed.js marks listed applications whose closing date has passed since the page was built.
    t, q = T[lang], ("?lang=cy" if lang == "cy" else "")
    return f"""<footer class="foot muted">
<p><a href="/{q}">{e(t["map"])}</a> · <a href="{path_for("councils", lang)}">{e(t["allc"])}</a> · <a href="/guide{q}">{e(t["guide"])}</a>{'' if lang == "cy" else ' · <a href="/blog">Blog</a>'} · <a href="/privacy{q}">{e(t["privacy"])}</a></p>
<p>{e(t["credit"])} <a href="https://www.planit.org.uk/" rel="noopener">PlanIt</a>. {e(t["by"])}: <a href="https://planninghelp.cymru/">planninghelp.cymru</a></p>
</footer>
</main>{'<script src="/support.js" defer></script><script src="/closed.js" defer></script>' if support else ''}</body></html>
"""


def crumbs(lang, trail):
    """trail: list of (name, path) after the home page."""
    items = [(T[lang]["brand"], "/" + ("?lang=cy" if lang == "cy" else ""))] + trail
    nav = " › ".join(f'<a href="{e(p)}">{e(n)}</a>' for n, p in items[:-1]) + f' › <span aria-current="page">{e(items[-1][0])}</span>'
    ld = {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": n, "item": BASE + p} for i, (n, p) in enumerate(items)]}
    return f'<nav class="crumbs muted" aria-label="{T[lang]["crumbs"]}">{nav}</nav>\n', ld


ORG = {"@type": "Organization", "@id": "https://planninghelp.cymru/#organization", "name": "Planning Help",
       "url": "https://planninghelp.cymru/"}
SITE_REF = {"@id": BASE + "/#website"}


def graph(*nodes):
    return {"@context": "https://schema.org", "@graph": [ORG, *nodes]}


def bbox(feats):
    pts = [f["geometry"]["coordinates"] for f in feats if f.get("geometry")]
    if not pts:
        return (51.3, -5.4, 53.5, -2.6)
    return (min(p[1] for p in pts), min(p[0] for p in pts), max(p[1] for p in pts), max(p[0] for p in pts))


def dataset(lang, name, desc, url, feats, place, box, updated):
    starts = sorted(f["properties"]["start"] for f in feats if f["properties"].get("start"))
    d = {"@type": "Dataset", "name": name, "description": desc, "url": url, "inLanguage": lang,
         "isAccessibleForFree": True, "publisher": {"@id": ORG["@id"]},
         "creditText": T[lang]["credit"].split(".")[0] + ".", "isBasedOn": "https://www.planit.org.uk/",
         "spatialCoverage": {"@type": "Place", "name": place,
                             "geo": {"@type": "GeoShape", "box": " ".join(str(round(x, 4)) for x in box)}},
         "dateModified": updated}
    if starts:
        d["temporalCoverage"] = f"{starts[0]}/{starts[-1]}"
    return d


def counts_block(lang, feats):
    t = T[lang]
    by = {s: 0 for s in STATES}
    for f in feats:
        by[f["properties"]["state"]] += 1
    n_open = sum(1 for f in feats if f["properties"]["open"])
    items = [f'<li><span class="tag notice">{e(t["open"])}</span> <b>{n_open:,}</b></li>'] + [
        f'<li><span class="tag st-{s}">{e(t["st"][s])}</span> <b>{by[s]:,}</b></li>' for s in STATES if by[s]]
    return f'<h2>{e(t["counts"])}: {e(n_apps(len(feats), lang))}</h2>\n<ul class="counts">{"".join(items)}</ul>\n'


def app_item(lang, f):
    t, p = T[lang], f["properties"]
    q = "&lang=cy" if lang == "cy" else ""
    where = p.get("address") or p.get("town") or ""
    title = e(p["desc"] or p["ref"])
    council = (f'<a data-council-link="{e(p.get("page") or p["name"])}" href="{e(p["url"])}" rel="noopener" target="_blank">%s</a>'
               if re.match(r"^https?://", p.get("url") or "", re.I) else "")
    if p.get("page"):
        title = f'<a href="{path_for(p["page"], lang)}">{title}</a>'
    tag = f'<span class="tag st-{p["state"]}">{e(t["st"][p["state"]])}</span>'
    if not p["open"]:
        # One short row: the rest is on the application's own page, or the council's if it has none.
        if council and not p.get("page"):
            title = council.replace("%s", title)
        line = " · ".join(e(x) for x in (p["ref"], fmt_day(p.get("start"), lang), where) if x)
        return f'<li class="app line"><h3>{title}</h3><p class="where">{line}</p><p class="tags">{tag}</p></li>\n'
    rows = [f'<dt>{e(t["ref"])}</dt><dd>{e(p["ref"])}</dd>',
            f'<dt>{e(t["type"])}</dt><dd>{e(t["types"].get(p["type"], t["types"]["Other"]))}</dd>',
            f'<dt>{e(t["recv"])}</dt><dd>{e(fmt_day(p.get("start"), lang))}</dd>']
    until = ""
    if p.get("close"):
        until = f' data-close="{e(p["close"])}"'      # site/closed.js checks this against today
        rows.append(f'<dt class="closes">{e(t["close"])}</dt><dd><b>{e(fmt_day(p["close"], lang))}</b>'
                    + (f'<br>{e(t["est"])}' if p.get("close_estimated") else "") + "</dd>")
    acts = []
    if council:
        acts.append(council.replace("%s", e(t["view"])))
    if f.get("geometry"):
        acts.append(f'<a href="/?app={quote(p["name"], safe="")}{q}">{e(t["onmap"])}</a>')
    return (f'<li class="app"{until}><h3>{title}</h3>\n<p class="where">{e(where)}</p>'
            f'<p class="tags"><span class="tag notice">{e(t["open"])}</span> {tag}</p>\n<dl>{"".join(rows)}</dl>\n<p class="acts">{" · ".join(acts)}</p></li>\n')


def app_list(lang, feats):
    return f'<ul class="apps" data-closed="{e(T[lang]["closed"])}">\n' +"".join(app_item(lang, f) for f in feats) + "</ul>\n"


def by_newest(feats):
    return sorted(feats, key=lambda f: (f["properties"].get("start") or "", f["properties"]["id"]), reverse=True)


def by_closing(feats):
    return sorted(feats, key=lambda f: (f["properties"].get("close") or "9999", f["properties"]["id"]))


def updated_line(lang, run):
    # Wrapped in markers so lastmod only moves when something other than this line changes.
    when = fmt_day(run[:10], lang) + (", " + run[11:16] + " UTC" if len(run) >= 16 else "")
    return f'<!--upd--><p class="muted">{e(T[lang]["updated"])} {e(when)}</p><!--/upd-->\n'


def stale_note(lang, a, info):
    if not info.get("stale"):
        return ""
    when = fmt_day(info.get("max_date") or "", lang)
    council = a["official_en"] if lang == "en" else a["soft_cy"]       # "gan Gyngor ...": soft mutation
    if info.get("reg_latest"):
        return (f'<p class="callout">{e(T[lang]["regh"].format(council=council, date=when, collected=fmt_day(info["reg_collected"] or "", lang), latest=fmt_day(info["reg_latest"], lang)))}</p>\n')
    return f'<p class="callout">{e(T[lang]["staleh"].format(council=council, date=when))}</p>\n'


def years_block(lang, slug, years, town=None, town_slug=None):
    """Links to the Worker's year pages: /<council>/applications/<year>[/<town>]."""
    if not years:
        return ""
    t = T[lang]
    h = t["townyears"].format(town=town) if town else t["years"]
    items = "".join(
        f'<li><a href="{path_for(f"{slug}/applications/{y}" + (f"/{town_slug}" if town_slug else ""), lang)}">{y}</a> '
        f'<span class="muted">{e(n_apps(n, lang))}</span></li>' for y, n in sorted(years.items(), reverse=True))
    return f'<h2 id="years">{e(h)}</h2>\n<ul class="years">{items}</ul>\n'


# ---- pages ----

def council_page(lang, a, info, feats, towns, years, run, updated):
    t, key, auth = T[lang], a["slug"], name_of(a, lang)
    n, n_open = len(feats), sum(1 for f in feats if f["properties"]["open"])
    if lang == "en":
        title = f"Planning applications in {a['en']}, Wales | Planning Map Cymru"
        h1 = f"Planning applications in {a['en']}"
        desc = (f"{n_apps(n, lang)} made to {a['official_en']} in the last 12 months, {n_open} open for comment now. "
                f"See them on a map of Wales and comment on the council's website.") if n else (
                f"Planning applications in {a['en']}, Wales, on Planning Map Cymru. No applications are listed yet.")
        intro = (f"Planning applications made to {a['official_en']} in the last 12 months, by status, with the ones "
                 f"open for comment first. {t['how']}")
    else:
        title = f"Ceisiadau cynllunio {a['in_cy']}, Cymru | Map Cynllunio Cymru"
        h1 = f"Ceisiadau cynllunio {a['in_cy']}"
        desc = (f"{n_apps(n, lang)} i {a['soft_cy']} yn y 12 mis diwethaf, {n_open} ar agor am sylwadau nawr. "
                f"Gwelwch nhw ar fap o Gymru a rhowch sylw ar wefan y cyngor.") if n else (
                f"Ceisiadau cynllunio {a['in_cy']}, Cymru, ar Fap Cynllunio Cymru. Nid oes ceisiadau wedi'u rhestru eto.")
        intro = (f"Ceisiadau cynllunio i {a['soft_cy']} yn y 12 mis diwethaf, fesul statws, gyda'r rhai sydd ar agor "
                 f"am sylwadau yn gyntaf. {t['how']}")
    url = BASE + path_for(key, lang)
    nav, bc = crumbs(lang, [(t["councils"], path_for("councils", lang)), (auth, path_for(key, lang))])
    nodes = [{"@type": "CollectionPage", "@id": url, "url": url, "name": title, "description": desc,
              "inLanguage": lang, "isPartOf": SITE_REF, "publisher": {"@id": ORG["@id"]}, "breadcrumb": bc}]
    indexable = bool(n or years)
    if n:
        dname = (f"Planning applications in {a['en']}, Wales (last 12 months)" if lang == "en"
                 else f"Ceisiadau cynllunio {a['in_cy']}, Cymru (12 mis diwethaf)")
        nodes.append(dataset(lang, dname, desc, url, feats, f"{auth}, {'Wales' if lang == 'en' else 'Cymru'}",
                             bbox(feats), updated))
    out = [head(lang, key, title, desc, graph(*nodes), noindex=not indexable), nav,
           f'<h1>{e(h1)}</h1>\n', stale_note(lang, a, info)]
    if not n:
        out.append(f'<p class="lede">{e("There are no applications from the last 12 months from " + a["official_en"] + " on the map yet." if lang == "en" else "Nid oes ceisiadau o’r 12 mis diwethaf gan " + a["soft_cy"] + " ar y map eto.")}</p>\n')
        out.append(years_block(lang, key, years))
        out.append(f'<p><a class="btn alt" href="{path_for("councils", lang)}">{e(t["allc"])}</a></p>\n')
        out.append(foot(lang))
        return "".join(out), indexable
    out.append(f'<p class="lede">{e(intro)}</p>\n')
    if a["slug"] == "gwynedd":
        out.append(f'<p class="callout">{e(t["eryri"])} <a href="{path_for("eryri", lang)}">{e(name_of(wales.BY_SLUG["eryri"], lang))}</a></p>\n')
    if a["slug"] == "powys":
        out.append(f'<p class="callout">{e(("Parts of Powys inside Bannau Brycheiniog National Park are decided by the national park authority, so they are on its page." if lang == "en" else "Mae rhannau o Bowys o fewn Parc Cenedlaethol Bannau Brycheiniog yn cael eu penderfynu gan awdurdod y parc cenedlaethol, felly maen nhw ar ei dudalen ef."))} <a href="{path_for("bannau-brycheiniog", lang)}">{e(name_of(wales.BY_SLUG["bannau-brycheiniog"], lang))}</a></p>\n')
    out.append(updated_line(lang, run))
    out.append(f'<p><a class="btn" href="/?council={quote(a["planit"])}{"&lang=cy" if lang == "cy" else ""}">{e(t["map"])}</a></p>\n')
    out.append(counts_block(lang, feats))
    opn = by_closing([f for f in feats if f["properties"]["open"]])
    out.append(f'<h2 id="open">{e(t["openh"])} ({len(opn):,})</h2>\n')
    out.append(app_list(lang, opn) if opn else f'<p>{e(t["noopen"])}</p>\n')
    if towns:
        out.append(f'<h2 id="towns">{e(t["townsh"])}</h2>\n<ul class="towns">')
        for town, tf in towns:
            out.append(f'<li><a href="{path_for(key + "/" + slugify(town), lang)}">{e(town_label(town, lang))}</a> '
                       f'<span class="muted">{e(n_apps(len(tf), lang))}</span></li>')
        out.append(f'</ul>\n<p class="muted">{e(t["more"].format(n=MIN_TOWN))}</p>\n')
    rest = by_newest([f for f in feats if not f["properties"]["open"]])[:RECENT]
    out.append(f'<h2 id="recent">{e(t["recent"])}</h2>\n' + app_list(lang, rest))
    out.append(years_block(lang, key, years))
    out.append(foot(lang))
    return "".join(out), indexable


def town_page(lang, a, town, feats, years, run):
    t, auth = T[lang], name_of(a, lang)
    key = a["slug"] + "/" + slugify(town)
    label = town_label(town, lang)
    n, n_open = len(feats), sum(1 for f in feats if f["properties"]["open"])
    if lang == "en":
        title = f"Planning applications in {label}, {auth} | Planning Map Cymru"
        h1 = f"Planning applications in {label}"
        desc = (f"{n_apps(n, lang)} in {town}, {auth}, Wales in the last 12 months, {n_open} open for comment now. "
                f"Dates, status and links to comment on the council's website.")
        intro = f"Planning applications in {town}, {auth}, from the last 12 months, newest first. {t['how']}"
    else:
        title = f"Ceisiadau cynllunio: {label}, {auth} | Map Cynllunio Cymru"
        h1 = f"Ceisiadau cynllunio: {label}"
        desc = (f"{n_apps(n, lang)} yn ardal {town}, {auth}, Cymru yn y 12 mis diwethaf, {n_open} ar agor am sylwadau nawr. "
                f"Dyddiadau, statws a dolenni i roi sylw ar wefan y cyngor.")
        intro = f"Ceisiadau cynllunio yn ardal {town}, {auth}, o'r 12 mis diwethaf, y mwyaf diweddar yn gyntaf. {t['how']}"
    url = BASE + path_for(key, lang)
    nav, bc = crumbs(lang, [(t["councils"], path_for("councils", lang)), (auth, path_for(a["slug"], lang)),
                            (label, path_for(key, lang))])
    ld = graph({"@type": "CollectionPage", "@id": url, "url": url, "name": title, "description": desc,
                "inLanguage": lang, "isPartOf": SITE_REF, "publisher": {"@id": ORG["@id"]}, "breadcrumb": bc,
                "about": {"@type": "Place", "name": f"{town}, {auth}"}})
    out = [head(lang, key, title, desc, ld), nav,
           f'<h1>{e(h1)}</h1>\n',
           f'<p class="lede">{e(intro)}</p>\n', updated_line(lang, run), counts_block(lang, feats)]
    opn = by_closing([f for f in feats if f["properties"]["open"]])
    out.append(f'<h2 id="open">{e(t["openh"])} ({len(opn):,})</h2>\n')
    out.append(app_list(lang, opn) if opn else f'<p>{e(t["noopen"])}</p>\n')
    rest = by_newest([f for f in feats if not f["properties"]["open"]])[:max(0, TOWN_MAX - len(opn))]
    if rest:
        out.append(f'<h2 id="recent">{e(t["others"])}</h2>\n' + app_list(lang, rest))
    out.append(years_block(lang, a["slug"], years, town=label, town_slug=slugify(town)))
    out.append(f'<p class="muted">{e(t["yearsnote"])}</p>\n')
    out.append(f'<p><a href="{path_for(a["slug"], lang)}">{e(("All planning applications in " + a["en"]) if lang == "en" else ("Pob cais cynllunio " + a["in_cy"]))}</a></p>\n')
    out.append(foot(lang))
    return "".join(out)


def councils_page(lang, live, all_feats, areas, run, updated):
    t = T[lang]
    if lang == "en":
        title = "Planning applications in Wales by council | Planning Map Cymru"
        h1 = "Planning applications in Wales by council"
        desc = ("Find planning applications by council in Wales: all 22 councils and the 3 national park "
                "authorities, on a map and in lists, in Welsh and English.")
        intro = ("Planning Map Cymru shows planning applications on a map, in Welsh and English, for every "
                 "council and national park authority in Wales.")
        parks_h = "National park authorities"
    else:
        title = "Ceisiadau cynllunio yng Nghymru fesul cyngor | Map Cynllunio Cymru"
        h1 = "Ceisiadau cynllunio yng Nghymru fesul cyngor"
        desc = ("Dewch o hyd i geisiadau cynllunio fesul cyngor yng Nghymru: pob un o'r 22 cyngor a'r 3 awdurdod "
                "parc cenedlaethol, ar fap ac mewn rhestrau, yn Gymraeg ac yn Saesneg.")
        intro = ("Mae Map Cynllunio Cymru yn dangos ceisiadau cynllunio ar fap, yn Gymraeg ac yn Saesneg, ar gyfer "
                 "pob cyngor ac awdurdod parc cenedlaethol yng Nghymru.")
        parks_h = "Awdurdodau parciau cenedlaethol"
    url = BASE + path_for("councils", lang)
    nav, bc = crumbs(lang, [(t["councils"], path_for("councils", lang))])
    dname = ("Planning applications in Wales (last 12 months)" if lang == "en"
             else "Ceisiadau cynllunio yng Nghymru (12 mis diwethaf)")
    ds = dataset(lang, dname, desc, url, all_feats, "Wales" if lang == "en" else "Cymru", bbox(all_feats), updated)
    ld = graph({"@type": "CollectionPage", "@id": url, "url": url, "name": title, "description": desc,
                "inLanguage": lang, "isPartOf": SITE_REF, "publisher": {"@id": ORG["@id"]}, "breadcrumb": bc}, ds)
    # Counts per authority for the table: last 12 months, open for comment now, and the newest date.
    stats = {}
    for f in all_feats:
        pr = f["properties"]
        st = stats.setdefault(pr["auth"], {"n": 0, "open": 0, "latest": ""})
        st["n"] += 1
        st["open"] += 1 if pr.get("open") else 0
        st["latest"] = max(st["latest"], pr.get("start") or "")
    if lang == "en":
        more = ("Each council decides planning applications in its own area, except inside the three national parks, "
                "where the national park authority decides them. Pick an authority to see its latest applications, "
                "the ones open for comment and its towns, or search a postcode on the map.")
        cols = ("Planning authority", "Last 12 months", "Open for comment", "Latest received")
        open_note = "Open for comment counts use estimated closing dates. Always check the date on the council's website."
        links = (f'<p class="btns"><a class="btn" href="/">Search the map</a> <a class="btn alt" href="/guide">How to comment</a></p>\n')
    else:
        more = ("Mae pob cyngor yn penderfynu ceisiadau cynllunio yn ei ardal ei hun, ac eithrio yn y tri pharc cenedlaethol, "
                "lle mae awdurdod y parc cenedlaethol yn eu penderfynu. Dewiswch awdurdod i weld ei geisiadau diweddaraf, "
                "y rhai sydd ar agor am sylwadau a'i drefi, neu chwiliwch am god post ar y map.")
        cols = ("Awdurdod cynllunio", "12 mis diwethaf", "Ar agor am sylwadau", "Derbyniwyd ddiwethaf")
        open_note = ("Mae'r niferoedd sydd ar agor am sylwadau yn defnyddio dyddiadau cau amcangyfrifedig. "
                     "Gwiriwch y dyddiad ar wefan y cyngor bob amser.")
        links = (f'<p class="btns"><a class="btn" href="/?lang=cy">Chwilio\'r map</a> <a class="btn alt" href="/guide?lang=cy">Sut i roi sylw</a></p>\n')
    out = [head(lang, "councils", title, desc, ld), nav, f'<h1>{e(h1)}</h1>\n<p class="lede">{e(intro)}</p>\n',
           f'<p>{e(more)}</p>\n', links, updated_line(lang, run)]
    for kind in ("council", "park"):
        out.append(f'<h2>{e(parks_h if kind == "park" else t["councils"])}</h2>\n')
        out.append('<div class="table-wrap"><table class="auth-table">\n<thead><tr>'
                   + "".join(f'<th scope="col">{e(c)}</th>' for c in cols) + '</tr></thead>\n<tbody>\n')
        rows = sorted((a for a in wales.AUTH.values() if a["kind"] == kind), key=lambda a: name_of(a, lang))
        for a in rows:
            st = stats.get(a["planit"], {"n": 0, "open": 0, "latest": ""})
            n = live.get(a["planit"], st["n"])
            ar = areas.get(a["planit"], {})
            latest = fmt_day(st["latest"], lang) if st["latest"] else "–"
            if ar.get("stale"):
                latest += " · " + (T[lang]["regto"].format(date=fmt_day(ar["reg_latest"], lang)) if ar.get("reg_latest")
                                   else T[lang]["datato"].format(date=fmt_day(ar.get("max_date") or "", lang)))
            out.append(f'<tr><th scope="row"><a href="{path_for(a["slug"], lang)}">{e(name_of(a, lang))}</a></th>'
                       f'<td>{n:,}</td><td>{st["open"]:,}</td><td>{e(latest)}</td></tr>\n')
        out.append("</tbody></table></div>\n")
    out.append(f'<p class="muted">{e(open_note)}</p>\n')
    out.append(f'<p class="muted">{e(t["how"])}</p>\n')
    out.append(foot(lang))
    return "".join(out)


# ---- data files for the Worker's pages ----

def record(r, today):
    """One application as stored in site/data/apps (short keys keep the files small)."""
    close, est = wales.closing(r["start_date"], r["consulted_date"])
    o = {"id": r["id"], "s": r["slug"], "n": r["name"], "r": r["reference"] or r["uid"] or "",
         "d": r["description"] or "", "a": r["address"] or "", "t": wales.norm_town(r["community"]),
         "pc": r["postcode"] or "", "ty": r["app_type"] if r["app_type"] in wales.TYPES else "Other",
         "st": wales.state_of(r["app_state"], r["decided_date"], r["area_name"]), "sd": r["start_date"] or "",
         "dd": r["decided_date"] or "", "cl": close.isoformat() if close else "", "ce": 1 if est else 0,
         "u": r["council_url"] if re.match(r"^https?://", r["council_url"] or "", re.I) else "",
         "ld": (r["last_different"] or r["last_changed"] or r["start_date"] or "")[:10]}
    if r["lat"] is not None and r["lng"] is not None:
        o["la"], o["lo"] = round(r["lat"], 5), round(r["lng"], 5)
    if '"council-register"' in (r["raw_json"] or ""):
        src = json.loads(r["raw_json"])
        if src.get("source") == "council-register":
            o["src"] = src.get("collected") or ""      # copied from the council's register on this date
    return o


def lines_json(items):
    """A JSON array with one item per line, so git stores only the lines that change."""
    return "[\n" + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in items) + "\n]\n"


def write_if_changed(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return
    path.write_text(text, encoding="utf-8")


def tpl_json():
    """Header, footer and words for the Worker's pages (worker/pages.js), so both look the same."""
    out = {"base": BASE, "states": STATES, "months": {"en": MONTHS, "cy": MIS}, "town_cy": TOWN_CY,
           "auth": {a["slug"]: {k: a[k] for k in ("planit", "en", "cy", "in_cy", "official_en", "official_cy", "soft_cy")}
                    for a in wales.AUTH.values()}}
    for lang in ("en", "cy"):
        out[lang] = {"top": head(lang, "%%KEY%%", "%%TITLE%%", "%%DESC%%", None), "foot": foot(lang, support=False), "t": T[lang]}
    return json.dumps(out, ensure_ascii=False, indent=0)


# ---- sitemap ----

def strip_volatile(s):
    s = re.sub(r"<!--upd-->.*?<!--/upd-->", "", s, flags=re.S)
    return re.sub(r'"dateModified":"[^"]*"', "", s)


def git_date(path):
    """Last commit date of a hand-written file, or None in a shallow clone (as in GitHub Actions)."""
    try:
        if subprocess.run(["git", "rev-parse", "--is-shallow-repository"], cwd=ROOT, capture_output=True,
                          text=True).stdout.strip() != "false":
            return None
        out = subprocess.run(["git", "log", "-1", "--format=%cs", "--", str(path)], cwd=ROOT,
                             capture_output=True, text=True).stdout.strip()
        return out or None
    except OSError:
        return None


def urlset(entries):
    xml = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for loc, lm, alts in entries:
        xml.append(f"<url><loc>{e(loc)}</loc><lastmod>{lm}</lastmod>"
                   + "".join(f'<xhtml:link rel="alternate" hreflang="{h}" href="{e(u)}"/>' for h, u in alts.items())
                   + "</url>")
    xml.append("</urlset>")
    return "\n".join(xml) + "\n"


def pair(path, lm):
    en, cy = BASE + path_for(path, "en"), BASE + path_for(path, "cy")
    alts = {"en": en, "cy": cy, "x-default": en}
    return [(en, lm, alts), (cy, lm, alts)]


# ---- main ----

def main(db_path=ROOT / "planning.db", site=SITE, today=None):
    site = Path(site)
    db = sqlite3.connect(db_path)
    db.row_factory = sqlite3.Row
    wales.assign_slugs(db)
    today = today or date.today()
    since = (today - timedelta(days=365)).isoformat()
    has_areas = db.execute("SELECT 1 FROM sqlite_master WHERE name='areas'").fetchone()
    areas = {r["area_name"]: dict(r) for r in db.execute("SELECT * FROM areas")} if has_areas else {}
    areas = wales.with_register(areas, wales.register_info(db))
    last = db.execute("SELECT max(finished_at) FROM runs WHERE status='ok'").fetchone()
    run = (last[0] if last else None) or today.isoformat()
    updated = run[:10]

    # Old lastmod values, so a page keeps its date when only the "Updated" line changed.
    old_lastmod = {}
    for sm in [site / "sitemap.xml", *(site / "sitemaps").glob("*.xml")]:
        if sm.exists():
            for loc, lm in re.findall(r"<loc>(.*?)</loc>\s*<lastmod>(.*?)</lastmod>", sm.read_text(encoding="utf-8")):
                old_lastmod[html.unescape(loc)] = lm

    # Read the old generated pages, then remove them (a town may have dropped below the threshold).
    old = {}
    for p in site.rglob("*.html"):
        txt = p.read_text(encoding="utf-8")
        if GEN in txt:
            old[p.relative_to(site).as_posix()] = txt
            p.unlink()
    old_data = {p.relative_to(site).as_posix() for p in (site / "data").rglob("*.json")} if (site / "data").exists() else set()
    new_data = set()

    pages, index = {}, {}

    def put(key, lang, text, indexable=True):
        pages[("cy/" if lang == "cy" else "") + key + ".html"] = text
        index[key] = indexable

    def put_data(rel, text):
        write_if_changed(site / rel, text)
        new_data.add(rel)

    live, all_recent, app_entries = {}, [], {}     # app_entries: slug -> {year: [(path, lastmod)]}
    n_apps_total = 0
    for a in wales.AUTH.values():
        slug, info = a["slug"], areas.get(a["planit"], {})
        rows = db.execute("SELECT rowid AS id, * FROM applications WHERE area_name=? ORDER BY start_date DESC, rowid DESC",
                          (a["planit"],)).fetchall()
        n_apps_total += len(rows)
        recent, shards, years, town_years, idx = [], {}, {}, {}, {}
        for r in rows:
            rec = record(r, today)
            q = wales.month(r["start_date"])
            shards.setdefault(q, []).append(rec)
            idx[rec["s"]] = q
            y = q[:4] if q != "undated" else "undated"
            if y != "undated":
                years.setdefault(y, []).append([rec["s"], rec["r"], rec["d"][:DESC_YEAR], rec["t"], slugify(rec["t"]),
                                                rec["st"], rec["sd"], rec["ty"], 1 if "la" in rec else 0, rec["ld"] or updated])
                if rec["t"]:
                    town_years.setdefault(rec["t"], {}).setdefault(y, 0)
                    town_years[rec["t"]][y] += 1
            app_entries.setdefault(slug, {}).setdefault(y, []).append(
                (f"{slug}/applications/{rec['s']}", rec["ld"] or updated))
            if (r["start_date"] or "") >= since and r["lat"] is not None and r["lng"] is not None:
                recent.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [rec["lo"], rec["la"]]},
                               "properties": map_props(r, today)})
        live[a["planit"]] = len(recent)
        all_recent += recent
        # The Worker's data for this council.
        for q, recs in shards.items():
            put_data(f"data/apps/{slug}/{q}.json", lines_json(sorted(recs, key=lambda x: (x["sd"], x["id"]), reverse=True)))
        n_idx = 1
        while n_idx * SHARD_TARGET < len(idx):
            n_idx *= 2
        buckets = {}
        for s, q in idx.items():
            buckets.setdefault(fnv(s) % n_idx, {})[s] = q
        for b, m in buckets.items():
            put_data(f"data/idx/{slug}/{b}.json", json.dumps(dict(sorted(m.items())), separators=(",", ":")) + "\n")
        for y, ys in years.items():
            put_data(f"data/years/{slug}/{y}.json", lines_json(ys))
        groups = {}
        for f in recent:
            town = wales.norm_town(f["properties"]["town"]) if f["properties"]["town"] else ""
            # Group by the community name only (not a postcode standing in for it).
            if town and not re.fullmatch(r"[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}", town):
                groups.setdefault(town, []).append(f)
        towns = sorted(((t, g) for t, g in groups.items() if len(g) >= MIN_TOWN), key=lambda x: x[0].lower())
        year_counts = {y: len(v) for y, v in years.items()}
        put_data(f"data/meta/{slug}.json", json.dumps({
            "n_idx": n_idx, "towns": sorted(slugify(t) for t, _ in towns), "years": year_counts,
            "stale": bool(info.get("stale")), "max_date": info.get("max_date"), "total": len(rows),
            "reg_collected": info.get("reg_collected"), "reg_latest": info.get("reg_latest")},
            ensure_ascii=False, separators=(",", ":")) + "\n")
        for lang in ("en", "cy"):
            text, ok = council_page(lang, a, info, recent, towns, year_counts, run, updated)
            put(slug, lang, text, indexable=ok)
            for town, tf in towns:
                put(slug + "/" + slugify(town), lang, town_page(lang, a, town, tf, town_years.get(town, {}), run))
    for lang in ("en", "cy"):
        put("councils", lang, councils_page(lang, live, all_recent, areas, run, updated))
    put_data("data/tpl.json", tpl_json())

    for rel, text in pages.items():
        out = site / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text, encoding="utf-8")
    for rel in old_data - new_data:
        (site / rel).unlink()
    for d in sorted((p for p in site.rglob("*") if p.is_dir()), key=lambda p: -len(p.parts)):
        if d != site and not any(d.iterdir()) and d.name != "fonts":
            d.rmdir()

    # ---- sitemaps ----
    def lastmod_for(loc, new_text, rel):
        prev = old.get(rel)
        if prev is not None and strip_volatile(prev) == strip_volatile(new_text) and loc in old_lastmod:
            return old_lastmod[loc]
        return today.isoformat()

    general = []    # hand-written and generated pages
    for name, path in (("index.html", "/"), ("guide.html", "/guide"), ("privacy.html", "/privacy")):
        en, cy = BASE + path, BASE + path + "?lang=cy"
        lm = git_date(site / name) or old_lastmod.get(en) or today.isoformat()
        alts = {"en": en, "cy": cy, "x-default": en}
        general += [(en, lm, alts), (cy, lm, alts)]
    for key, ok in index.items():
        if not ok:
            continue
        en, cy = BASE + path_for(key, "en"), BASE + path_for(key, "cy")
        alts = {"en": en, "cy": cy, "x-default": en}
        general.append((en, lastmod_for(en, pages[key + ".html"], key + ".html"), alts))
        general.append((cy, lastmod_for(cy, pages["cy/" + key + ".html"], "cy/" + key + ".html"), alts))
    for slug, by_year in app_entries.items():     # year pages: newest application's lastmod in that year
        for y, items in by_year.items():
            if y != "undated":
                general += pair(f"{slug}/applications/{y}", max(lm for _, lm in items))
    n_app_urls = 2 * sum(len(v) for by in app_entries.values() for v in by.values())
    smdir = site / "sitemaps"
    if smdir.exists():
        shutil.rmtree(smdir)
    if len(general) + n_app_urls <= SITEMAP_SPLIT:
        entries = general + [x for by in app_entries.values() for v in by.values() for p, lm in v for x in pair(p, lm)]
        (site / "sitemap.xml").write_text(urlset(entries), encoding="utf-8")
        files = 1
    else:
        # A sitemap index: the general pages (written here), then one sitemap per council per year of
        # applications. Those are drawn by the Worker (worker/pages.js) from data/years/, because as
        # files they would add hundreds of megabytes to the repository. Each stays well under the
        # 50,000-address limit (Cardiff has about 3,000 applications a year, so about 6,000 addresses).
        smdir.mkdir(parents=True)
        undated = [x for by in app_entries.values() for p, lm in by.get("undated", []) for x in pair(p, lm)]
        (smdir / "pages.xml").write_text(urlset(general + undated), encoding="utf-8")
        idx_xml = ['<?xml version="1.0" encoding="UTF-8"?>',
                   '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
                   f"<sitemap><loc>{BASE}/sitemaps/pages.xml</loc><lastmod>{max(lm for _, lm, _ in general + undated)}</lastmod></sitemap>"]
        parts = 1
        for slug, by_year in sorted(app_entries.items()):
            for y, items in sorted(by_year.items()):
                if y != "undated":
                    idx_xml.append(f"<sitemap><loc>{BASE}/sitemaps/{slug}-{y}.xml</loc><lastmod>{max(lm for _, lm in items)[:10]}</lastmod></sitemap>")
                    parts += 1
        idx_xml.append("</sitemapindex>")
        (site / "sitemap.xml").write_text("\n".join(idx_xml) + "\n", encoding="utf-8")
        files = parts + 1
    print(f"build_pages: {n_apps_total} applications, {len(pages)} pages ({sum(index.values())} indexable keys), "
          f"{len(new_data)} data files, {len(general) + n_app_urls} sitemap addresses in {files} file(s)")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--db", default=str(ROOT / "planning.db"))
    p.add_argument("--site", default=str(SITE))
    a = p.parse_args()
    main(a.db, a.site)
