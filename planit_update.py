"""Nightly PlanIt collector for the Wales planning tracker.

  python planit_update.py                      # all Wales, source changed in last 2 days
  python planit_update.py --auth Ceredigion --days 30
  python planit_update.py --auth Gwynedd --start 2025-01-01 --end 2025-03-31   # backfill
"""
import argparse, json, os, sqlite3, sys, time
from datetime import datetime
from zoneinfo import ZoneInfo
import requests

# The contact email comes from the PLANIT_CONTACT environment variable (a GitHub
# Actions variable in the workflow), so it is not written into the public code.
CONTACT = os.environ.get("PLANIT_CONTACT", "").strip()
USER_AGENT = f"WalesPlanningTracker/0.1 (+mailto:{CONTACT})"
BASE = "https://www.planit.org.uk/api/applics/json"
AREAS = "https://www.planit.org.uk/api/areas/json"
DB_PATH = "planning.db"
PAGE_SIZE = 100
DELAY = 60               # seconds between requests (PlanIt guideline)
MAX_REQUESTS = 250       # per run; PlanIt guideline is about 300 a day
USE_SELECT = True        # set False if PlanIt rejects the select/alias syntax

FIELDS = ["name", "area_name", "uid", "reference", "address", "postcode", "description",
          "app_type", "app_state", "app_size", "start_date", "consulted_date", "decided_date",
          "location_x", "location_y", "url", "last_changed", "last_different",
          "community:other_fields->parish", "ward_name:other_fields->ward_name"]
SORT = "last_different,name"

SCHEMA = """
CREATE TABLE IF NOT EXISTS applications (
    name TEXT PRIMARY KEY, area_name TEXT NOT NULL, uid TEXT, reference TEXT,
    address TEXT, postcode TEXT, description TEXT,
    app_type TEXT, app_state TEXT, app_size TEXT,
    start_date TEXT, consulted_date TEXT, decided_date TEXT,
    community TEXT, ward_name TEXT, lat REAL, lng REAL,
    council_url TEXT, last_changed TEXT, raw_json TEXT NOT NULL,
    first_seen TEXT NOT NULL DEFAULT (datetime('now')),
    last_updated TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_app_area_start ON applications (area_name, start_date);
CREATE INDEX IF NOT EXISTS idx_app_state ON applications (app_state);
CREATE INDEX IF NOT EXISTS idx_app_postcode ON applications (postcode);
CREATE TABLE IF NOT EXISTS runs (
    run_id INTEGER PRIMARY KEY AUTOINCREMENT, area_name TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT,
    records_seen INTEGER DEFAULT 0, status TEXT, message TEXT);
"""
COLS = ["name", "area_name", "uid", "reference", "address", "postcode", "description",
        "app_type", "app_state", "app_size", "start_date", "consulted_date", "decided_date",
        "community", "ward_name", "lat", "lng", "council_url", "last_changed", "raw_json"]
UPSERT = (f"INSERT INTO applications ({', '.join(COLS)}) VALUES ({', '.join(':' + c for c in COLS)}) "
          "ON CONFLICT(name) DO UPDATE SET "
          + ", ".join(f"{c}=excluded.{c}" for c in COLS if c != "name")
          + ", last_updated=datetime('now')")


REQUESTS_MADE = 0        # across the whole run, so the cap covers every authority together


class Stop(Exception):
    """PlanIt refused, or the run must end."""


def in_window():
    """PlanIt asks for automated requests only between 18:00 and 06:00 UK time."""
    hour = datetime.now(ZoneInfo("Europe/London")).hour
    return hour >= 18 or hour < 6


def connect(path=DB_PATH):
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    return db


def to_row(rec):
    other = rec.get("other_fields") or {}
    row = {c: rec.get(c) for c in COLS}
    row["community"] = rec.get("community") or other.get("parish")
    row["ward_name"] = rec.get("ward_name") or other.get("ward_name")
    row["lat"], row["lng"] = rec.get("location_y"), rec.get("location_x")
    row["council_url"] = rec.get("url")
    row["raw_json"] = json.dumps(rec)
    return row


def get_page(session, params, url=BASE):
    for _ in range(3):
        r = session.get(url, params=params, timeout=90)
        if r.status_code == 429:
            try:
                wait = int(r.headers.get("Retry-After", 300))
            except ValueError:
                wait = 300
            print(f"  429 received, waiting {wait}s")
            time.sleep(wait)
            continue
        if r.status_code == 403:
            raise Stop("403 from PlanIt - stop and contact PlanIt; do not retry or work around it")
        if r.status_code == 400:
            try:
                msg = r.json().get("error", r.text[:300])
            except ValueError:
                msg = r.text[:300]
            raise Stop(f"400 from PlanIt: {msg}")
        r.raise_for_status()
        data = r.json()
        # PlanIt leaves out 'total' when nothing matches (e.g. a stale authority), so only
        # a reply without 'records' is treated as unexpected.
        if "records" not in data:
            # Not a normal page of results: log its shape so we can see what PlanIt said.
            snippet = r.text[:400].replace("\n", " ")
            raise Stop(f"unexpected reply from PlanIt (keys: {sorted(data)}): {snippet}")
        return data
    raise Stop("still rate limited after 3 attempts")


def collect(db, auth, filters):
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    params = {"auth": auth, "pg_sz": PAGE_SIZE, "compress": "on", **filters}
    if USE_SELECT:
        params["select"] = ",".join(FIELDS)
        params["sort"] = SORT
    run_id = db.execute("INSERT INTO runs (area_name) VALUES (?)", (auth,)).lastrowid
    db.commit()
    global REQUESTS_MADE
    seen, index, status, message = 0, 0, "ok", None
    try:
        while True:
            if REQUESTS_MADE >= MAX_REQUESTS:
                raise Stop(f"request cap of {MAX_REQUESTS} reached; resume tomorrow")
            if not in_window():
                raise Stop("outside PlanIt's 18:00-06:00 UK window; resume tonight")
            if REQUESTS_MADE:
                time.sleep(DELAY)
            REQUESTS_MADE += 1
            result = get_page(session, {**params, "index": index})
            records = result.get("records", [])
            db.executemany(UPSERT, [to_row(r) for r in records])
            db.commit()
            seen += len(records)
            total = result.get("total") or 0
            print(f"  request {REQUESTS_MADE}: {seen} of {total} records")
            if not records or result["to"] + 1 >= total:
                break
            index = result["to"] + 1
    except (Stop, requests.RequestException) as e:
        status, message = "error", str(e)
        print(f"  STOPPED: {e}")
    db.execute("UPDATE runs SET finished_at=datetime('now'), records_seen=?, status=?, message=? "
               "WHERE run_id=?", (seen, status, message, run_id))
    db.commit()
    return status == "ok"


def areas(out="areas_wales.json"):
    """Two requests: Welsh planning areas with counts and dates, then PlanIt's stale list."""
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    wales = get_page(session, {"region": "Wales", "pg_sz": 60, "compress": "on",
                               "select": "area_name,total,min_date,max_date,valid_locations,postcode_locations"},
                     url=AREAS)
    time.sleep(DELAY)
    stale = get_page(session, {"area_type": "stale", "pg_sz": 500, "compress": "on",
                               "select": "area_name"}, url=AREAS)
    names = {r["area_name"] for r in wales.get("records", [])}
    result = {"wales": wales, "stale_in_wales": sorted(r["area_name"] for r in stale.get("records", [])
                                                       if r.get("area_name") in names),
              "stale_total_uk": stale.get("total")}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=1, ensure_ascii=False)
    for r in wales.get("records", []):
        print(json.dumps(r, ensure_ascii=False))
    print("Stale in Wales:", result["stale_in_wales"] or "none")
    print(f"Saved to {out}")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--auth", default="Wales", help="PlanIt area name, or several separated by commas")
    p.add_argument("--days", type=int, default=2)
    p.add_argument("--start")
    p.add_argument("--end")
    p.add_argument("--areas", action="store_true", help="report Welsh planning areas (two requests) and stop")
    a = p.parse_args()
    if not CONTACT:
        sys.exit("PLANIT_CONTACT is empty: set it to the project's contact email before contacting PlanIt.")
    if "@" not in CONTACT or not CONTACT.isascii() or " " in CONTACT:
        # Describe the problem without printing the address itself.
        sys.exit(f"PLANIT_CONTACT is set ({len(CONTACT)} characters) but does not look like a plain email "
                 f"address: has '@': {'@' in CONTACT}, plain characters only: {CONTACT.isascii()}, "
                 f"contains spaces: {' ' in CONTACT}. Re-enter it, typed rather than pasted.")
    if not in_window():
        sys.exit("PlanIt asks for automated requests only between 18:00 and 06:00 UK time. Try again tonight.")
    if a.areas:
        return areas()
    if a.start or a.end:
        filters = {k: v for k, v in (("start_date", a.start), ("end_date", a.end)) if v}
    else:
        filters = {"different": a.days}
    db, ok = connect(), True
    for auth in [x.strip() for x in a.auth.split(",") if x.strip()]:   # e.g. --auth Ceredigion,Powys
        print(f"Collecting {auth} with {filters}")
        ok = collect(db, auth, filters) and ok
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
