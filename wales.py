"""Shared facts and helpers for the Planning Map Cymru scripts (plain Python, no libraries).

AUTHORITIES lists every planning authority in Wales: 22 councils and 3 national park authorities,
with the area name PlanIt uses for each (checked against PlanIt's areas list on 10 December 2026),
the web address slug, and the English and Welsh names used on the pages.

The Welsh names and phrases ("ym Mhowys", "Cyngor Sir Gâr") were machine-written: they still need
a fluent speaker's review.
"""
import re
import sqlite3
from datetime import date, timedelta

# PlanIt area name, slug, English name, Welsh name, Welsh "in ..." phrase,
# English official name, Welsh official name, kind ("council" or "park").
AUTHORITIES = [
    ("Blaenau Gwent", "blaenau-gwent", "Blaenau Gwent", "Blaenau Gwent", "ym Mlaenau Gwent",
     "Blaenau Gwent County Borough Council", "Cyngor Bwrdeistref Sirol Blaenau Gwent", "council"),
    ("Bridgend", "bridgend", "Bridgend", "Pen-y-bont ar Ogwr", "ym Mhen-y-bont ar Ogwr",
     "Bridgend County Borough Council", "Cyngor Bwrdeistref Sirol Pen-y-bont ar Ogwr", "council"),
    ("Caerphilly", "caerphilly", "Caerphilly", "Caerffili", "yng Nghaerffili",
     "Caerphilly County Borough Council", "Cyngor Bwrdeistref Sirol Caerffili", "council"),
    ("Cardiff", "cardiff", "Cardiff", "Caerdydd", "yng Nghaerdydd",
     "Cardiff Council", "Cyngor Caerdydd", "council"),
    ("Carmarthenshire", "carmarthenshire", "Carmarthenshire", "Sir Gaerfyrddin", "yn Sir Gaerfyrddin",
     "Carmarthenshire County Council", "Cyngor Sir Gâr", "council"),
    ("Ceredigion", "ceredigion", "Ceredigion", "Ceredigion", "yng Ngheredigion",
     "Ceredigion County Council", "Cyngor Sir Ceredigion", "council"),
    ("Conwy", "conwy", "Conwy", "Conwy", "yng Nghonwy",
     "Conwy County Borough Council", "Cyngor Bwrdeistref Sirol Conwy", "council"),
    ("Denbighshire", "denbighshire", "Denbighshire", "Sir Ddinbych", "yn Sir Ddinbych",
     "Denbighshire County Council", "Cyngor Sir Ddinbych", "council"),
    ("Flintshire", "flintshire", "Flintshire", "Sir y Fflint", "yn Sir y Fflint",
     "Flintshire County Council", "Cyngor Sir y Fflint", "council"),
    ("Gwynedd", "gwynedd", "Gwynedd", "Gwynedd", "yng Ngwynedd",
     "Gwynedd Council", "Cyngor Gwynedd", "council"),
    ("Anglesey", "isle-of-anglesey", "Isle of Anglesey", "Ynys Môn", "yn Ynys Môn",
     "Isle of Anglesey County Council", "Cyngor Sir Ynys Môn", "council"),
    ("Merthyr Tydfil", "merthyr-tydfil", "Merthyr Tydfil", "Merthyr Tudful", "ym Merthyr Tudful",
     "Merthyr Tydfil County Borough Council", "Cyngor Bwrdeistref Sirol Merthyr Tudful", "council"),
    ("Monmouthshire", "monmouthshire", "Monmouthshire", "Sir Fynwy", "yn Sir Fynwy",
     "Monmouthshire County Council", "Cyngor Sir Fynwy", "council"),
    ("Neath", "neath-port-talbot", "Neath Port Talbot", "Castell-nedd Port Talbot", "yng Nghastell-nedd Port Talbot",
     "Neath Port Talbot Council", "Cyngor Castell-nedd Port Talbot", "council"),
    ("Newport", "newport", "Newport", "Casnewydd", "yng Nghasnewydd",
     "Newport City Council", "Cyngor Dinas Casnewydd", "council"),
    ("Pembrokeshire", "pembrokeshire", "Pembrokeshire", "Sir Benfro", "yn Sir Benfro",
     "Pembrokeshire County Council", "Cyngor Sir Penfro", "council"),
    ("Powys", "powys", "Powys", "Powys", "ym Mhowys",
     "Powys County Council", "Cyngor Sir Powys", "council"),
    ("Rhondda", "rhondda-cynon-taf", "Rhondda Cynon Taf", "Rhondda Cynon Taf", "yn Rhondda Cynon Taf",
     "Rhondda Cynon Taf County Borough Council", "Cyngor Bwrdeistref Sirol Rhondda Cynon Taf", "council"),
    ("Swansea", "swansea", "Swansea", "Abertawe", "yn Abertawe",
     "Swansea Council", "Cyngor Abertawe", "council"),
    ("Torfaen", "torfaen", "Torfaen", "Torfaen", "yn Nhorfaen",
     "Torfaen County Borough Council", "Cyngor Bwrdeistref Sirol Torfaen", "council"),
    ("Glamorgan", "vale-of-glamorgan", "Vale of Glamorgan", "Bro Morgannwg", "ym Mro Morgannwg",
     "Vale of Glamorgan Council", "Cyngor Bro Morgannwg", "council"),
    ("Wrexham", "wrexham", "Wrexham", "Wrecsam", "yn Wrecsam",
     "Wrexham County Borough Council", "Cyngor Bwrdeistref Sirol Wrecsam", "council"),
    ("Brecon Beacons", "bannau-brycheiniog", "Bannau Brycheiniog National Park", "Parc Cenedlaethol Bannau Brycheiniog",
     "ym Mharc Cenedlaethol Bannau Brycheiniog", "Bannau Brycheiniog National Park Authority",
     "Awdurdod Parc Cenedlaethol Bannau Brycheiniog", "park"),
    ("Snowdonia", "eryri", "Eryri National Park", "Parc Cenedlaethol Eryri", "ym Mharc Cenedlaethol Eryri",
     "Eryri National Park Authority", "Awdurdod Parc Cenedlaethol Eryri", "park"),
    ("Pembroke Coast", "pembrokeshire-coast", "Pembrokeshire Coast National Park", "Parc Cenedlaethol Arfordir Penfro",
     "ym Mharc Cenedlaethol Arfordir Penfro", "Pembrokeshire Coast National Park Authority",
     "Awdurdod Parc Cenedlaethol Arfordir Penfro", "park"),
]
KEYS = ("planit", "slug", "en", "cy", "in_cy", "official_en", "official_cy", "kind")
AUTH = {a[0]: dict(zip(KEYS, a)) for a in AUTHORITIES}          # PlanIt area name -> details
BY_SLUG = {a[1]: dict(zip(KEYS, a)) for a in AUTHORITIES}       # slug -> details
PLANIT_NAMES = [a[0] for a in AUTHORITIES]
for _a in AUTH.values():
    # Welsh soft mutation after "i" / "gan": Cyngor -> Gyngor (Awdurdod does not change).
    _a["soft_cy"] = ("G" + _a["official_cy"][1:]) if _a["official_cy"].startswith("Cyngor") else _a["official_cy"]

STATE = {"Undecided": "Undecided", "Permitted": "Permitted", "Conditions": "Permitted",
         "Rejected": "Rejected", "Withdrawn": "Withdrawn"}      # anything else -> "Other"
# PlanIt reports some authorities' new applications as "Permitted" while they have no decision date
# (checked December 2026: Eryri/Snowdonia, 111 of 112 such rows are undecided). For these
# authorities a "Permitted" with no decided_date is shown as Undecided.
STATE_UNRELIABLE = {"Snowdonia"}


def state_of(app_state, decided_date, area_name):
    """Map state shown on the map and the pages (shared by export_geojson.py and build_pages.py)."""
    if area_name in STATE_UNRELIABLE and app_state in ("Permitted", "Conditions") and not decided_date:
        return "Undecided"
    return STATE.get(app_state, "Other")


TYPES = {"Full", "Outline", "Conditions", "Heritage", "Amendment", "Trees", "Advertising", "Telecoms"}
COMMENT_DAYS = 21      # indicative; used only when no consultation end date is published


def slugify(s):
    s = (s or "").lower().replace("&", " and ").replace("'", "").replace("’", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def norm_town(t):
    """PlanIt sometimes names the same community two ways ("Presteigne", "Presteigne Community")."""
    return re.sub(r"\s+community$", "", (t or "").strip(), flags=re.I)


def parse_day(d):
    try:
        return date.fromisoformat(d[:10])
    except (TypeError, ValueError):
        return None


def closing(start, consulted):
    """(closing date, estimated?). Every closing date is shown as an estimate (a project rule): the
    consultation end date when PlanIt or the register has one, otherwise 21 days from the start.
    Councils extend and re-open consultations, so people must check with the council."""
    s, c = parse_day(start), parse_day(consulted)
    if c:
        return c, True
    if s:
        return s + timedelta(days=COMMENT_DAYS), True
    return None, False


def month(start):
    """The file an application's record goes in: one per council per calendar month, or per quarter
    before 2015 (fewer applications then, and it keeps the site under Cloudflare's file limit)."""
    d = parse_day(start)
    if not d:
        return "undated"
    return f"{d.year}-{d.month:02d}" if d.year >= 2015 else f"{d.year}-q{(d.month - 1) // 3 + 1}"


def quarter(start):
    d = parse_day(start)
    return f"{d.year}-q{(d.month - 1) // 3 + 1}" if d else "undated"


def ensure_columns(db):
    """Columns added after the first version of planning.db (safe to run every time)."""
    have = {r[1] for r in db.execute("PRAGMA table_info(applications)")}
    if "last_different" not in have:
        db.execute("ALTER TABLE applications ADD COLUMN last_different TEXT")
        db.execute("UPDATE applications SET last_different = json_extract(raw_json, '$.last_different')")
    if "slug" not in have:
        db.execute("ALTER TABLE applications ADD COLUMN slug TEXT")
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_app_slug ON applications (area_name, slug)")
    db.commit()


def register_info(db):
    """Applications copied from council registers (import_council_records.py), per PlanIt area:
    {area: {"n": count, "latest": newest start date, "collected": newest collection date}}."""
    out = {}
    for r in db.execute("SELECT area_name, count(*), max(start_date), max(json_extract(raw_json, '$.collected')) "
                        "FROM applications WHERE json_extract(raw_json, '$.source') = 'council-register' "
                        "GROUP BY area_name"):
        out[r[0]] = {"n": r[1], "latest": r[2], "collected": r[3]}
    return out


def with_register(areas, reg):
    """Add the register dates to a stale area when they are newer than PlanIt's last date."""
    for name, g in reg.items():
        a = areas.get(name)
        if a and a.get("stale") and g["latest"] and g["latest"] > (a.get("max_date") or ""):
            a["reg_collected"], a["reg_latest"] = g["collected"], g["latest"]
    return areas


def assign_slugs(db):
    """Give every application a web address slug, once. Slugs never change after that, so links stay put.

    The slug is the council reference in lower case with dashes (P/26/1497/FUL -> p-26-1497-ful). If two
    references in one council give the same slug, or a slug looks like a year, the later one gets "-<id>".
    """
    ensure_columns(db)
    taken = {}
    for area, slug in db.execute("SELECT area_name, slug FROM applications WHERE slug IS NOT NULL"):
        taken.setdefault(area, set()).add(slug)
    new = []
    for rowid, area, uid, ref in db.execute(
            "SELECT rowid, area_name, uid, reference FROM applications WHERE slug IS NULL ORDER BY rowid"):
        base = slugify(ref or uid) or f"app-{rowid}"
        s = base
        if s in taken.get(area, ()) or re.fullmatch(r"\d{4}", s):
            s = f"{base}-{rowid}"
        taken.setdefault(area, set()).add(s)
        new.append((s, rowid))
    db.executemany("UPDATE applications SET slug=? WHERE rowid=?", new)
    db.commit()
    return len(new)


def connect_ro(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    return db
