"""Build the crawlable council and town pages, the councils index and sitemap.xml.

Reads site/applications.geojson (written by export_geojson.py) and writes plain HTML into site/:

  site/councils.html            Wales index: every council, pilot ones linked, others "coming later"
  site/<council>.html           one page per pilot council (noindex while it has no applications)
  site/<council>/<town>.html    one page per town or community with at least MIN_TOWN applications
  site/cy/...                   the same pages in Welsh
  site/sitemap.xml              every indexable page, with hreflang pairs and lastmod

Runs nightly after the export (see .github/workflows/planit.yml). Plain Python, no libraries.
Every generated file carries <meta name="generator" content="build_pages.py">; the script deletes
old generated files first, so a town that drops below the threshold loses its page.

It links to the council's own page for each application and never copies documents. Comment
closing dates keep the "estimated, check with the council" note, as on the map.

Run it by hand with:  python build_pages.py
"""

import html
import json
import re
import subprocess
from datetime import date
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
BASE = "https://map.planninghelp.cymru"
GEN = '<meta name="generator" content="build_pages.py">'
MIN_TOWN = 5        # a town or community gets its own page from this many applications
RECENT = 20         # latest applications listed on a council page (besides those open for comment)

# Every planning authority in Wales: 22 councils and 3 national park authorities.
# slug, English name, Welsh name, English official name, Welsh official name, "in" phrase in Welsh.
COUNCILS = [
    ("blaenau-gwent", "Blaenau Gwent", "Blaenau Gwent"),
    ("bridgend", "Bridgend", "Pen-y-bont ar Ogwr"),
    ("caerphilly", "Caerphilly", "Caerffili"),
    ("cardiff", "Cardiff", "Caerdydd"),
    ("carmarthenshire", "Carmarthenshire", "Sir Gaerfyrddin"),
    ("ceredigion", "Ceredigion", "Ceredigion"),
    ("conwy", "Conwy", "Conwy"),
    ("denbighshire", "Denbighshire", "Sir Ddinbych"),
    ("flintshire", "Flintshire", "Sir y Fflint"),
    ("gwynedd", "Gwynedd", "Gwynedd"),
    ("isle-of-anglesey", "Isle of Anglesey", "Ynys Môn"),
    ("merthyr-tydfil", "Merthyr Tydfil", "Merthyr Tudful"),
    ("monmouthshire", "Monmouthshire", "Sir Fynwy"),
    ("neath-port-talbot", "Neath Port Talbot", "Castell-nedd Port Talbot"),
    ("newport", "Newport", "Casnewydd"),
    ("pembrokeshire", "Pembrokeshire", "Sir Benfro"),
    ("powys", "Powys", "Powys"),
    ("rhondda-cynon-taf", "Rhondda Cynon Taf", "Rhondda Cynon Taf"),
    ("swansea", "Swansea", "Abertawe"),
    ("torfaen", "Torfaen", "Torfaen"),
    ("vale-of-glamorgan", "Vale of Glamorgan", "Bro Morgannwg"),
    ("wrexham", "Wrexham", "Wrecsam"),
]
PARKS = [
    ("Bannau Brycheiniog National Park", "Parc Cenedlaethol Bannau Brycheiniog"),
    ("Eryri National Park", "Parc Cenedlaethol Eryri"),
    ("Pembrokeshire Coast National Park", "Parc Cenedlaethol Arfordir Penfro"),
]
# The pilot: PlanIt area name -> details for its page. Add a council here when the nightly run widens.
PILOT = {
    "Powys": {
        "slug": "powys",
        "official": ("Powys County Council", "Cyngor Sir Powys"),
        "soft_cy": "Gyngor Sir Powys",   # after i, o, gan (soft mutation)
        "in_cy": "ym Mhowys",
        "box": (51.74, -3.95, 52.92, -2.95),
        "note": ("Parts of Powys inside Bannau Brycheiniog National Park are decided by the national park "
                 "authority, so they are not on this map yet.",
                 "Mae rhannau o Bowys o fewn Parc Cenedlaethol Bannau Brycheiniog yn cael eu penderfynu gan "
                 "awdurdod y parc cenedlaethol, felly nid ydynt ar y map hwn eto."),
    },
    "Ceredigion": {
        "slug": "ceredigion",
        "official": ("Ceredigion County Council", "Cyngor Sir Ceredigion"),
        "soft_cy": "Gyngor Sir Ceredigion",
        "in_cy": "yng Ngheredigion",
        "box": (51.95, -4.72, 52.57, -3.65),
        "note": ("", ""),
    },
}
# Welsh names for some towns and communities (PlanIt gives the English name). Shown alongside it.
TOWN_CY = {
    "Welshpool": "Y Trallwng", "Newtown and Llanllwchaiarn": "Y Drenewydd a Llanllwchaearn",
    "Llandrindod Wells": "Llandrindod", "Presteigne": "Llanandras", "Knighton": "Tref-y-clawdd",
    "Churchstoke": "Yr Ystog", "Guilsfield": "Cegidfa", "Kerry": "Ceri", "Berriew": "Aberriw",
    "Hay": "Y Gelli Gandryll", "Brecon": "Aberhonddu", "Builth": "Llanfair-ym-Muallt",
    "Crickhowell": "Crucywel", "Montgomery": "Trefaldwyn",
}

STATES = ["Undecided", "Permitted", "Rejected", "Withdrawn", "Other"]
MIS = ["Ionawr", "Chwefror", "Mawrth", "Ebrill", "Mai", "Mehefin", "Gorffennaf", "Awst", "Medi",
       "Hydref", "Tachwedd", "Rhagfyr"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
          "October", "November", "December"]

# Every string on the generated pages, in both languages.
T = {
    "en": {
        "brand": "Planning Map Cymru", "other": "Cymraeg", "skip": "Skip to content",
        "home": "Map", "councils": "Councils",
        "st": {"Undecided": "Undecided", "Permitted": "Approved", "Rejected": "Refused",
               "Withdrawn": "Withdrawn", "Other": "Other"},
        "types": {"Full": "Full", "Outline": "Outline", "Conditions": "Conditions", "Heritage": "Heritage",
                  "Amendment": "Amendment", "Trees": "Trees", "Advertising": "Advert", "Telecoms": "Telecoms",
                  "Other": "Other"},
        "open": "Open for comment", "ref": "Reference", "recv": "Received", "close": "Comments close",
        "est": "Estimated. Check with the council.", "type": "Type",
        "view": "View on council website", "onmap": "Show on the map",
        "openh": "Open for comment now", "noopen": "None are open for comment at the moment.",
        "recent": "Latest applications", "others": "Other applications in the last 12 months",
        "townsh": "Towns and communities", "counts": "In the last 12 months",
        "total": "applications", "updated": "Updated", "kicker": "Planning applications",
        "how": "To read the plans and documents, or to comment, use the link to the council's website. "
               "You comment there, not on this site.",
        "credit": "Planning data from PlanIt, gathered from council registers. Pins and places can be "
                  "approximate: some locations come from the postcode.",
        "guide": "How to comment on a planning application", "map": "Open the map",
        "privacy": "Privacy", "by": "A Planning Help project",
        "allc": "All councils in Wales",
        "more": "Places with fewer than {n} applications are on the map and the council page.",
    },
    "cy": {
        "brand": "Map Cynllunio Cymru", "other": "English", "skip": "Neidio i'r cynnwys",
        "home": "Map", "councils": "Cynghorau",
        "st": {"Undecided": "Heb benderfynu", "Permitted": "Cymeradwywyd", "Rejected": "Gwrthodwyd",
               "Withdrawn": "Tynnwyd yn ôl", "Other": "Arall"},
        "types": {"Full": "Llawn", "Outline": "Amlinellol", "Conditions": "Amodau", "Heritage": "Treftadaeth",
                  "Amendment": "Diwygiad", "Trees": "Coed", "Advertising": "Hysbyseb", "Telecoms": "Telathrebu",
                  "Other": "Arall"},
        "open": "Ar agor am sylwadau", "ref": "Cyfeirnod", "recv": "Derbyniwyd", "close": "Sylwadau'n cau",
        "est": "Amcangyfrif. Gwiriwch gyda'r cyngor.", "type": "Math",
        "view": "Gweld ar wefan y cyngor", "onmap": "Dangos ar y map",
        "openh": "Ar agor am sylwadau nawr", "noopen": "Nid oes yr un ar agor am sylwadau ar hyn o bryd.",
        "recent": "Y ceisiadau diweddaraf", "others": "Ceisiadau eraill yn y 12 mis diwethaf",
        "townsh": "Trefi a chymunedau", "counts": "Yn y 12 mis diwethaf",
        "total": "cais", "updated": "Diweddarwyd", "kicker": "Ceisiadau cynllunio",
        "how": "I ddarllen y cynlluniau a'r dogfennau, neu i roi sylw, dilynwch y ddolen i wefan y cyngor. "
               "Yno rydych chi'n rhoi sylw, nid ar y wefan hon.",
        "credit": "Data cynllunio gan PlanIt, wedi'i gasglu o gofrestrau cynghorau. Gall pinnau a lleoedd "
                  "fod yn fras: daw rhai lleoliadau o'r cod post.",
        "guide": "Sut i roi sylw ar gais cynllunio", "map": "Agor y map",
        "privacy": "Preifatrwydd", "by": "Un o brosiectau Planning Help",
        "allc": "Pob cyngor yng Nghymru",
        "more": "Mae lleoedd â llai na {n} cais ar y map ac ar dudalen y cyngor.",
    },
}

LOGO = ('<svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" '
        'fill="#31594f"/><path d="M14 17.6h4L16.6 29a.6.6 0 0 1-1.2 0z" fill="#d7e3df"/><ellipse cx="16" cy="29.2" '
        'rx="4.6" ry="1.5" fill="none" stroke="#ffd43b" stroke-width="1.2"/><rect x="4.5" y="3.2" width="23" '
        'height="15.2" rx="2.6" fill="#ffd43b"/><rect x="8.5" y="7.3" width="15" height="2.4" rx="1.2" '
        'fill="#1d1a05"/><rect x="8.5" y="11.7" width="9.5" height="2.4" rx="1.2" fill="#1d1a05"/></svg>')

e = lambda s: html.escape(str(s or ""), quote=True)


def slugify(s):
    s = s.lower().replace("&", " and ").replace("'", "").replace("’", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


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
        return f"{n} cais" if n == 1 else f"{n} o geisiadau"
    return f"{n} application" if n == 1 else f"{n} applications"


# ---- page parts ----

def head(lang, key, title, desc, ld, noindex=False):
    alt = "en" if lang == "cy" else "cy"
    links = "" if noindex else (
        f'<link rel="canonical" href="{BASE}{path_for(key, lang)}">\n'
        f'<link rel="alternate" hreflang="en" href="{BASE}{path_for(key, "en")}">\n'
        f'<link rel="alternate" hreflang="cy" href="{BASE}{path_for(key, "cy")}">\n'
        f'<link rel="alternate" hreflang="x-default" href="{BASE}{path_for(key, "en")}">\n')
    robots = '<meta name="robots" content="noindex,follow">\n' if noindex else ""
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
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False, separators=(",", ":"))}</script>
</head><body>
<a class="skip" href="#main">{e(T[lang]["skip"])}</a>
<header class="bar"><a class="mark" href="/{'?lang=cy' if lang == 'cy' else ''}">{LOGO}<span>{e(T[lang]["brand"])}</span></a><nav><a class="lang" href="{path_for(key, alt)}" lang="{alt}" hreflang="{alt}">{e(T[lang]["other"])}</a></nav></header>
<main class="page" id="main">
"""


def foot(lang):
    t, q = T[lang], ("?lang=cy" if lang == "cy" else "")
    return f"""<footer class="foot muted">
<p><a href="/{q}">{e(t["map"])}</a> · <a href="{path_for("councils", lang)}">{e(t["allc"])}</a> · <a href="/guide{q}">{e(t["guide"])}</a> · <a href="/privacy{q}">{e(t["privacy"])}</a></p>
<p>{e(t["credit"])} <a href="https://www.planit.org.uk/" rel="noopener">PlanIt</a>. {e(t["by"])}: <a href="https://planninghelp.cymru/">planninghelp.cymru</a></p>
</footer>
</main></body></html>
"""


def crumbs(lang, trail):
    """trail: list of (name, path) after the home page."""
    items = [("Planning Map Cymru" if lang == "en" else "Map Cynllunio Cymru", "/" + ("?lang=cy" if lang == "cy" else ""))] + trail
    nav = " › ".join(f'<a href="{e(p)}">{e(n)}</a>' for n, p in items[:-1]) + f' › <span aria-current="page">{e(items[-1][0])}</span>'
    ld = {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": n, "item": BASE + p} for i, (n, p) in enumerate(items)]}
    return f'<nav class="crumbs muted" aria-label="{"Breadcrumb" if lang == "en" else "Briwsion bara"}">{nav}</nav>\n', ld


ORG = {"@type": "Organization", "@id": "https://planninghelp.cymru/#organization", "name": "Planning Help",
       "url": "https://planninghelp.cymru/"}
SITE_REF = {"@id": BASE + "/#website"}


def graph(*nodes):
    return {"@context": "https://schema.org", "@graph": [ORG, *nodes]}


def dataset(lang, name, desc, url, feats, place, box, updated):
    starts = sorted(f["properties"]["start"] for f in feats if f["properties"].get("start"))
    d = {"@type": "Dataset", "name": name, "description": desc, "url": url, "inLanguage": lang,
         "isAccessibleForFree": True, "publisher": {"@id": ORG["@id"]},
         "creditText": T[lang]["credit"].split(".")[0] + ".", "isBasedOn": "https://www.planit.org.uk/",
         "spatialCoverage": {"@type": "Place", "name": place,
                             "geo": {"@type": "GeoShape", "box": " ".join(str(x) for x in box)}},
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
    items = [f'<li><span class="tag notice">{e(t["open"])}</span> <b>{n_open}</b></li>'] + [
        f'<li><span class="tag st-{s}">{e(t["st"][s])}</span> <b>{by[s]}</b></li>' for s in STATES if by[s]]
    return f'<h2>{e(t["counts"])}: {e(n_apps(len(feats), lang))}</h2>\n<ul class="counts">{"".join(items)}</ul>\n'


def app_item(lang, f):
    t, p = T[lang], f["properties"]
    q = "&lang=cy" if lang == "cy" else ""
    where = p.get("address") or p.get("town") or ""
    rows = [f'<dt>{e(t["ref"])}</dt><dd>{e(p["ref"])}</dd>',
            f'<dt>{e(t["type"])}</dt><dd>{e(t["types"].get(p["type"], t["types"]["Other"]))}</dd>',
            f'<dt>{e(t["recv"])}</dt><dd>{e(fmt_day(p.get("start"), lang))}</dd>']
    if p["open"] and p.get("close"):
        rows.append(f'<dt>{e(t["close"])}</dt><dd><b>{e(fmt_day(p["close"], lang))}</b>'
                    + (f'<br>{e(t["est"])}' if p.get("close_estimated") else "") + "</dd>")
    tags = (f'<span class="tag notice">{e(t["open"])}</span> ' if p["open"] else "") + \
           f'<span class="tag st-{p["state"]}">{e(t["st"][p["state"]])}</span>'
    acts = []
    if re.match(r"^https?://", p.get("url") or "", re.I):
        acts.append(f'<a href="{e(p["url"])}" rel="noopener" target="_blank">{e(t["view"])}</a>')
    if f.get("geometry"):
        acts.append(f'<a href="/?app={quote(p["name"], safe="")}{q}">{e(t["onmap"])}</a>')
    return (f'<li class="app"><h3>{e(p["desc"] or p["ref"])}</h3>\n<p class="where">{e(where)}</p>'
            f'<p class="tags">{tags}</p>\n<dl>{"".join(rows)}</dl>\n<p class="acts">{" · ".join(acts)}</p></li>\n')


def app_list(lang, feats):
    return '<ul class="apps">\n' + "".join(app_item(lang, f) for f in feats) + "</ul>\n"


def by_newest(feats):
    return sorted(feats, key=lambda f: (f["properties"].get("start") or "", f["properties"]["id"]), reverse=True)


def by_closing(feats):
    return sorted(feats, key=lambda f: (f["properties"].get("close") or "9999", f["properties"]["id"]))


def updated_line(lang, run):
    # Wrapped in markers so lastmod only moves when something other than this line changes.
    when = fmt_day(run[:10], lang) + (", " + run[11:16] + " UTC" if len(run) >= 16 else "")
    return f'<!--upd--><p class="muted">{e(T[lang]["updated"])} {e(when)}</p><!--/upd-->\n'


# ---- pages ----

def council_page(lang, auth, info, feats, towns, run, updated):
    t, key = T[lang], info["slug"]
    name_en, name_cy = info["official"]
    off = name_cy if lang == "cy" else name_en
    n, n_open = len(feats), sum(1 for f in feats if f["properties"]["open"])
    if lang == "en":
        title = f"Planning applications in {auth}, Wales | Planning Map Cymru"
        h1 = f"Planning applications in {auth}"
        desc = (f"{n_apps(n, lang)} made to {name_en} in the last 12 months, {n_open} open for comment now. "
                f"See them on a map of Wales and comment on the council's website.") if n else (
                f"Planning applications in {auth}, Wales, on Planning Map Cymru. No applications are listed yet.")
        intro = (f"Planning applications made to {name_en} in the last 12 months, by status, with the ones "
                 f"open for comment first. {t['how']}")
    else:
        title = f"Ceisiadau cynllunio {info['in_cy']}, Cymru | Map Cynllunio Cymru"
        h1 = f"Ceisiadau cynllunio {info['in_cy']}"
        desc = (f"{n_apps(n, lang)} i {info['soft_cy']} yn y 12 mis diwethaf, {n_open} ar agor am sylwadau nawr. "
                f"Gwelwch nhw ar fap o Gymru a rhowch sylw ar wefan y cyngor.") if n else (
                f"Ceisiadau cynllunio {info['in_cy']}, Cymru, ar Fap Cynllunio Cymru. Nid oes ceisiadau wedi'u rhestru eto.")
        intro = (f"Ceisiadau cynllunio i {info['soft_cy']} yn y 12 mis diwethaf, fesul statws, gyda'r rhai sydd ar agor "
                 f"am sylwadau yn gyntaf. {t['how']}")
    url = BASE + path_for(key, lang)
    nav, bc = crumbs(lang, [(t["councils"], path_for("councils", lang)), (auth, path_for(key, lang))])
    nodes = [{"@type": "CollectionPage", "@id": url, "url": url, "name": title, "description": desc,
              "inLanguage": lang, "isPartOf": SITE_REF, "publisher": {"@id": ORG["@id"]}, "breadcrumb": bc}]
    if n:
        dname = (f"Planning applications in {auth}, Wales (last 12 months)" if lang == "en"
                 else f"Ceisiadau cynllunio {info['in_cy']}, Cymru (12 mis diwethaf)")
        nodes.append(dataset(lang, dname, desc, url, feats, f"{auth}, {'Wales' if lang == 'en' else 'Cymru'}",
                             info["box"], updated))
    out = [head(lang, key, title, desc, graph(*nodes), noindex=not n), nav,
           f'<p class="kicker-line muted">{e(t["kicker"])} · {e(off)}</p>\n<h1>{e(h1)}</h1>\n']
    if not n:
        out.append(f'<p class="lede">{e("There are no applications from " + name_en + " on the map yet. PlanIt, where the data comes from, has had no new records from this council recently." if lang == "en" else "Nid oes ceisiadau gan " + info["soft_cy"] + " ar y map eto. Nid yw PlanIt, ffynhonnell y data, wedi cael cofnodion newydd gan y cyngor hwn yn ddiweddar.")}</p>\n')
        out.append(f'<p><a class="btn alt" href="{path_for("councils", lang)}">{e(t["allc"])}</a></p>\n')
        out.append(foot(lang))
        return "".join(out)
    out.append(f'<p class="lede">{e(intro)}</p>\n')
    if info["note"][0]:
        out.append(f'<p class="callout">{e(info["note"][1 if lang == "cy" else 0])}</p>\n')
    out.append(updated_line(lang, run))
    out.append(f'<p><a class="btn" href="/?council={quote(auth)}{"&lang=cy" if lang == "cy" else ""}">{e(t["map"])}</a></p>\n')
    out.append(counts_block(lang, feats))
    opn = by_closing([f for f in feats if f["properties"]["open"]])
    out.append(f'<h2 id="open">{e(t["openh"])} ({len(opn)})</h2>\n')
    out.append(app_list(lang, opn) if opn else f'<p>{e(t["noopen"])}</p>\n')
    if towns:
        out.append(f'<h2 id="towns">{e(t["townsh"])}</h2>\n<ul class="towns">')
        for town, tf in towns:
            out.append(f'<li><a href="{path_for(key + "/" + slugify(town), lang)}">{e(town_label(town, lang))}</a> '
                       f'<span class="muted">{e(n_apps(len(tf), lang))}</span></li>')
        out.append(f'</ul>\n<p class="muted">{e(t["more"].format(n=MIN_TOWN))}</p>\n')
    rest = by_newest([f for f in feats if not f["properties"]["open"]])[:RECENT]
    out.append(f'<h2 id="recent">{e(t["recent"])}</h2>\n' + app_list(lang, rest))
    out.append(foot(lang))
    return "".join(out)


def town_page(lang, auth, info, town, feats, run):
    t = T[lang]
    key = info["slug"] + "/" + slugify(town)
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
    nav, bc = crumbs(lang, [(t["councils"], path_for("councils", lang)), (auth, path_for(info["slug"], lang)),
                            (label, path_for(key, lang))])
    ld = graph({"@type": "CollectionPage", "@id": url, "url": url, "name": title, "description": desc,
                "inLanguage": lang, "isPartOf": SITE_REF, "publisher": {"@id": ORG["@id"]}, "breadcrumb": bc,
                "about": {"@type": "Place", "name": f"{town}, {auth}"}})
    out = [head(lang, key, title, desc, ld), nav,
           f'<p class="kicker-line muted">{e(t["kicker"])} · {e(auth)}</p>\n<h1>{e(h1)}</h1>\n',
           f'<p class="lede">{e(intro)}</p>\n', updated_line(lang, run), counts_block(lang, feats)]
    opn = by_closing([f for f in feats if f["properties"]["open"]])
    out.append(f'<h2 id="open">{e(t["openh"])} ({len(opn)})</h2>\n')
    out.append(app_list(lang, opn) if opn else f'<p>{e(t["noopen"])}</p>\n')
    rest = by_newest([f for f in feats if not f["properties"]["open"]])
    if rest:
        out.append(f'<h2 id="recent">{e(t["others"])}</h2>\n' + app_list(lang, rest))
    out.append(f'<p><a href="{path_for(info["slug"], lang)}">{e(("All planning applications in " + auth) if lang == "en" else ("Pob cais cynllunio " + info["in_cy"]))}</a></p>\n')
    out.append(foot(lang))
    return "".join(out)


def councils_page(lang, live, all_feats, run, updated):
    t = T[lang]
    if lang == "en":
        title = "Planning applications in Wales by council | Planning Map Cymru"
        h1 = "Planning applications in Wales by council"
        desc = ("Find planning applications by council in Wales. Powys and Ceredigion are on the map now; "
                "the other Welsh councils and national parks are coming later.")
        intro = ("Planning Map Cymru shows planning applications on a map, in Welsh and English. It starts with "
                 "a pilot in Powys and Ceredigion. The other councils and national park authorities in Wales are "
                 "coming later.")
        later, parks_h = "coming later", "National park authorities"
    else:
        title = "Ceisiadau cynllunio yng Nghymru fesul cyngor | Map Cynllunio Cymru"
        h1 = "Ceisiadau cynllunio yng Nghymru fesul cyngor"
        desc = ("Dewch o hyd i geisiadau cynllunio fesul cyngor yng Nghymru. Mae Powys a Cheredigion ar y map nawr; "
                "bydd cynghorau a pharciau cenedlaethol eraill Cymru yn dod yn nes ymlaen.")
        intro = ("Mae Map Cynllunio Cymru yn dangos ceisiadau cynllunio ar fap, yn Gymraeg ac yn Saesneg. Mae'n "
                 "dechrau gyda chynllun peilot ym Mhowys a Cheredigion. Bydd cynghorau ac awdurdodau parciau "
                 "cenedlaethol eraill Cymru yn dod yn nes ymlaen.")
        later, parks_h = "yn dod yn nes ymlaen", "Awdurdodau parciau cenedlaethol"
    url = BASE + path_for("councils", lang)
    nav, bc = crumbs(lang, [(t["councils"], path_for("councils", lang))])
    dname = ("Planning applications in Wales (pilot: Powys and Ceredigion, last 12 months)" if lang == "en"
             else "Ceisiadau cynllunio yng Nghymru (peilot: Powys a Cheredigion, 12 mis diwethaf)")
    ds = dataset(lang, dname, desc, url, all_feats, "Wales" if lang == "en" else "Cymru",
                 (51.74, -4.72, 52.92, -2.95), updated)
    ld = graph({"@type": "CollectionPage", "@id": url, "url": url, "name": title, "description": desc,
                "inLanguage": lang, "isPartOf": SITE_REF, "publisher": {"@id": ORG["@id"]}, "breadcrumb": bc}, ds)
    out = [head(lang, "councils", title, desc, ld), nav, f'<h1>{e(h1)}</h1>\n<p class="lede">{e(intro)}</p>\n',
           updated_line(lang, run), '<ul class="councils">\n']
    for slug, en, cy in COUNCILS:
        name = cy if lang == "cy" else en
        auth = next((a for a, i in PILOT.items() if i["slug"] == slug), None)
        if auth and live.get(auth):
            out.append(f'<li><a href="{path_for(slug, lang)}"><b>{e(name)}</b></a> '
                       f'<span class="muted">{e(n_apps(live[auth], lang))}</span></li>\n')
        elif auth:
            out.append(f'<li><a href="{path_for(slug, lang)}"><b>{e(name)}</b></a> '
                       f'<span class="muted">{e("no applications yet" if lang == "en" else "dim ceisiadau eto")}</span></li>\n')
        else:
            out.append(f'<li>{e(name)} <span class="muted">({e(later)})</span></li>\n')
    out.append(f'</ul>\n<h2>{e(parks_h)}</h2>\n<ul class="councils">\n')
    for en, cy in PARKS:
        out.append(f'<li>{e(cy if lang == "cy" else en)} <span class="muted">({e(later)})</span></li>\n')
    out.append(f'</ul>\n<p class="muted">{e(t["how"])}</p>\n')
    out.append(foot(lang))
    return "".join(out)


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


def main():
    data = json.loads((SITE / "applications.geojson").read_text(encoding="utf-8"))
    run = data.get("last_ok_run") or data.get("generated") or ""
    today = date.today().isoformat()
    updated = (run[:10] or today)
    feats = [f for f in data["features"] if f.get("geometry")]
    for f in feats:
        p = f["properties"]
        p["state"] = p.get("state") if p.get("state") in STATES else "Other"
        p["type"] = p.get("type") or "Other"
        p["open"] = 1 if p.get("open") else 0

    # Old lastmod values, so a page keeps its date when only the "Updated" line changed.
    old_lastmod = {}
    sm = SITE / "sitemap.xml"
    if sm.exists():
        for loc, lm in re.findall(r"<loc>(.*?)</loc>\s*<lastmod>(.*?)</lastmod>", sm.read_text(encoding="utf-8")):
            old_lastmod[html.unescape(loc)] = lm

    # Read the old generated pages, then remove them (a town may have dropped below the threshold).
    old = {}
    for p in SITE.rglob("*.html"):
        txt = p.read_text(encoding="utf-8")
        if GEN in txt:
            old[p.relative_to(SITE).as_posix()] = txt
            p.unlink()
    for d in sorted((p for p in SITE.rglob("*") if p.is_dir()), key=lambda p: -len(p.parts)):
        if d != SITE and not any(d.iterdir()) and d.name != "fonts":
            d.rmdir()

    pages = {}      # relative file -> html
    index = {}      # key -> indexable?

    def put(key, lang, text, indexable=True):
        rel = ("cy/" if lang == "cy" else "") + key + ".html"
        pages[rel] = text
        index[key] = indexable

    live = {}
    for auth, info in PILOT.items():
        af = [f for f in feats if f["properties"].get("auth") == auth]
        live[auth] = len(af)
        groups = {}
        for f in af:
            # PlanIt sometimes names the same community two ways ("Presteigne", "Presteigne Community").
            town = re.sub(r"\s+community$", "", (f["properties"].get("town") or "").strip(), flags=re.I)
            if town:
                groups.setdefault(town, []).append(f)
        towns = sorted(((t, g) for t, g in groups.items() if len(g) >= MIN_TOWN), key=lambda x: x[0].lower())
        for lang in ("en", "cy"):
            put(info["slug"], lang, council_page(lang, auth, info, af, towns, run, updated), indexable=bool(af))
            for town, tf in towns:
                put(info["slug"] + "/" + slugify(town), lang, town_page(lang, auth, info, town, tf, run))
    pilot_feats = [f for f in feats if f["properties"].get("auth") in PILOT]
    for lang in ("en", "cy"):
        put("councils", lang, councils_page(lang, live, pilot_feats, run, updated))

    for rel, text in pages.items():
        out = SITE / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text, encoding="utf-8")

    # sitemap.xml: hand-written pages (English at the clean URL, Welsh at ?lang=cy), then generated pages.
    def lastmod_for(loc, new_text, rel):
        prev = old.get(rel)
        if prev is not None and strip_volatile(prev) == strip_volatile(new_text) and loc in old_lastmod:
            return old_lastmod[loc]
        return today

    entries = []    # (loc, lastmod, {hreflang: href})
    for name, path in (("index.html", "/"), ("guide.html", "/guide"), ("privacy.html", "/privacy")):
        en, cy = BASE + path, BASE + path + "?lang=cy"
        lm = git_date(SITE / name) or old_lastmod.get(en) or today
        alts = {"en": en, "cy": cy, "x-default": en}
        entries += [(en, lm, alts), (cy, lm, alts)]
    for key, ok in index.items():
        if not ok:
            continue
        en, cy = BASE + path_for(key, "en"), BASE + path_for(key, "cy")
        alts = {"en": en, "cy": cy, "x-default": en}
        entries.append((en, lastmod_for(en, pages[key + ".html"], key + ".html"), alts))
        entries.append((cy, lastmod_for(cy, pages["cy/" + key + ".html"], "cy/" + key + ".html"), alts))
    xml = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for loc, lm, alts in entries:
        xml.append(f"<url><loc>{e(loc)}</loc><lastmod>{lm}</lastmod>"
                   + "".join(f'<xhtml:link rel="alternate" hreflang="{h}" href="{e(u)}"/>' for h, u in alts.items())
                   + "</url>")
    xml.append("</urlset>")
    sm.write_text("\n".join(xml) + "\n", encoding="utf-8")
    print(f"build_pages: {len(pages)} pages ({sum(index.values())} indexable keys), {len(entries)} sitemap URLs")


if __name__ == "__main__":
    main()
