"""Nightly PlanIt collector for Planning Map Cymru.

  python planit_update.py --nightly                    # what the nightly job runs (see below)
  python planit_update.py --nightly --backfill off     # only the update, no history
  python planit_update.py --areas                      # Welsh area report (2 requests) and stop
  python planit_update.py --auth Powys --days 30       # one-off: records changed in the last 30 days
  python planit_update.py --auth Gwynedd --start 2025-01-01 --end 2025-03-31   # one-off date range

A nightly run does three things, in this order, and stops early if it runs out of requests or time:

1. Update (always first). Every Welsh application whose PlanIt record changed in the last 3 days
   (PlanIt's "different" filter), asked for Wales as a whole. Three days, not one, so a missed night
   is caught up the next night. If PlanIt does not accept "Wales" as an area, it asks each of the
   25 Welsh planning authorities in turn instead.
2. Area check: two requests for PlanIt's list of Welsh areas and its list of stale areas, saved in
   the `areas` table so the map can say "PlanIt has had no new data from this council since ...".
3. Backfill (if switched on): uses the requests left over to fetch older applications for the whole
   of Wales together, one calendar month at a time, newest month first, back to BACKFILL_FROM.
   Where it got to is saved in the `backfill` table, so each night carries on from the oldest month
   already done. It never finishes one council before starting the next.

PlanIt's rules, which this script enforces and which must not be loosened:
- requests only between 18:00 and 06:00 UK time (the run stops STOP_MARGIN minutes before 06:00)
- DELAY (60 s) between requests, MAX_REQUESTS (250) at most per run, a User-Agent with a contact email
- on a 403 (PlanIt's are temporary): wait, then try again, at most RETRIES_403 times
- on a CAPTCHA, repeated 403s or repeated 429s: stop at once and tell Oliver; never work around a block
"""
import argparse, json, os, sqlite3, sys, time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
import requests

import wales

# The contact email comes from the PLANIT_CONTACT environment variable (a GitHub
# Actions variable in the workflow), so it is not written into the public code.
CONTACT = os.environ.get("PLANIT_CONTACT", "").strip()
USER_AGENT = f"WalesPlanningTracker/0.2 (+mailto:{CONTACT})"
BASE = "https://www.planit.org.uk/api/applics/json"
AREAS = "https://www.planit.org.uk/api/areas/json"
DB_PATH = "planning.db"
UK = ZoneInfo("Europe/London")

# PlanIt's own default page size is 300. With our select list a record is about 0.7 kB, so 500 a
# page is about 360 kB, well under PlanIt's 1,000 kB cap on one reply. If PlanIt ever says a page is
# too big, the script halves the page size and asks again.
PAGE_SIZE = int(os.environ.get("PLANIT_PAGE_SIZE", "500"))
DELAY = 60               # seconds between requests (PlanIt guideline)
MAX_REQUESTS = 250       # per run, everything together; PlanIt guideline is about 300 a day
RETRIES_403 = 2          # tries after a 403, each after Retry-After or 5 minutes; they count as requests
SAFETY = 10              # requests the area check and backfill always leave unused
STOP_MARGIN = 30         # minutes before 06:00 UK time when the run stops asking
REQUEST_ALLOWANCE = 120  # seconds allowed for one request (PlanIt can take up to 45 s to answer)
UPDATE_DAYS = 3
SCOPE = os.environ.get("PLANIT_SCOPE", "Wales")   # PlanIt area that covers every Welsh authority
# How far back the backfill goes. 2015 covers the last ten years of planning history, the part most
# useful to residents, and keeps the site's data files at the sizes measured in the pull request.
# Set the BACKFILL_FROM repository variable to an earlier date (PlanIt goes back to 1999) to go further.
BACKFILL_FROM = os.environ.get("BACKFILL_FROM", "").strip() or "2015-01-01"
# A slow backfill: at most this many requests a night go on older applications (500 records each),
# so most nights use well under PlanIt's allowance. Newest months come first, so the last year or
# two arrive within a few nights and older years trickle in after. Set the BACKFILL_PER_NIGHT
# repository variable to change it (the 250-a-night cap and the 10 spare always apply).
BACKFILL_PER_NIGHT = int(os.environ.get("BACKFILL_PER_NIGHT", "").strip() or "40")
USE_SELECT = True        # set False if PlanIt rejects the select/alias syntax

FIELDS = ["name", "area_name", "uid", "reference", "address", "postcode", "description",
          "app_type", "app_state", "app_size", "start_date", "consulted_date", "decided_date",
          "location_x", "location_y", "url", "last_changed", "last_different",
          "community:other_fields->parish", "ward_name:other_fields->ward_name"]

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
-- Where the backfill has got to. One row per scope ("Wales").
-- done_to: the oldest date already fully fetched (NULL before the first month is finished).
-- win_end: the last day of the month being fetched now; next_index: the next PlanIt result index in it.
-- mode: "region" (one query for all of Wales) or "authorities" (one query per authority, auth_pos says which).
CREATE TABLE IF NOT EXISTS backfill (
    scope TEXT PRIMARY KEY, floor TEXT NOT NULL, done_to TEXT, win_end TEXT NOT NULL,
    next_index INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT 'region', auth_pos INTEGER NOT NULL DEFAULT 0,
    finished INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, records INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT);
-- PlanIt's view of each Welsh area, refreshed nightly (two requests).
CREATE TABLE IF NOT EXISTS areas (
    area_name TEXT PRIMARY KEY, total INTEGER, min_date TEXT, max_date TEXT,
    valid_locations INTEGER, postcode_locations INTEGER, stale INTEGER NOT NULL DEFAULT 0, checked_at TEXT);
"""
COLS = ["name", "area_name", "uid", "reference", "address", "postcode", "description",
        "app_type", "app_state", "app_size", "start_date", "consulted_date", "decided_date",
        "community", "ward_name", "lat", "lng", "council_url", "last_changed", "last_different", "raw_json"]
UPSERT = (f"INSERT INTO applications ({', '.join(COLS)}) VALUES ({', '.join(':' + c for c in COLS)}) "
          "ON CONFLICT(name) DO UPDATE SET "
          + ", ".join(f"{c}=excluded.{c}" for c in COLS if c != "name")
          + ", last_updated=datetime('now')")


class Refused(Exception):
    """PlanIt refused (CAPTCHA, repeated 403 or 429): stop everything and tell Oliver."""


class BadRequest(Exception):
    """PlanIt said 400 to one query (bad area name, query too slow, page too big)."""


class OutOfRoom(Exception):
    """No requests or no time left tonight. Not an error: carry on tomorrow."""


def in_window(now):
    """PlanIt asks for automated requests only between 18:00 and 06:00 UK time."""
    h = now.astimezone(UK).hour
    return h >= 18 or h < 6


def next_six(now):
    """06:00 UK time at the end of the night that contains `now`."""
    t = now.astimezone(UK)
    six = t.replace(hour=6, minute=0, second=0, microsecond=0)
    return six + timedelta(days=1) if t.hour >= 6 else six


class Client:
    """Every PlanIt request goes through here, so the delay, the cap and the clock always apply."""

    def __init__(self, session=None, max_requests=MAX_REQUESTS, delay=DELAY, now=None, sleep=time.sleep,
                 max_minutes=None, stop_margin=STOP_MARGIN):
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self.max = min(max_requests, MAX_REQUESTS)      # never more than the agreed cap
        self.delay = max(delay, 0)
        self.now = now or (lambda: datetime.now(UK))
        self.sleep = sleep
        self.made = 0
        self.last = None
        start = self.now()
        self.stop_at = next_six(start) - timedelta(minutes=stop_margin)
        if max_minutes:
            self.stop_at = min(self.stop_at, start + timedelta(minutes=max_minutes))

    def room(self, reserve=0):
        """None if another request is allowed, otherwise the reason."""
        if self.made >= self.max - reserve:
            return f"request budget used ({self.made} of {self.max}, keeping {reserve} spare)"
        now = self.now()
        if not in_window(now):
            return "outside PlanIt's 18:00-06:00 UK window"
        if now + timedelta(seconds=self.delay + REQUEST_ALLOWANCE) >= self.stop_at:
            return f"too close to the stop time ({self.stop_at.astimezone(UK):%H:%M} UK)"
        return None

    def get(self, params, url=BASE, reserve=0):
        rate_limited = forbidden = 0
        while True:
            why = self.room(reserve)
            if why:
                raise OutOfRoom(why)
            if self.last is not None:
                wait = self.delay - (self.now() - self.last).total_seconds()
                if wait > 0:
                    self.sleep(wait)
            self.made += 1
            r = self.session.get(url, params=params, timeout=90)
            self.last = self.now()
            if r.status_code == 429:
                rate_limited += 1
                if rate_limited >= 2:
                    raise Refused("repeated 429s from PlanIt - stop and contact PlanIt; do not retry or work around it")
            if r.status_code == 403:
                forbidden += 1
                if forbidden > RETRIES_403 or "captcha" in r.text.lower():
                    raise Refused("403 from PlanIt - stop and contact PlanIt; do not retry again or work around it")
            if r.status_code in (403, 429):
                try:
                    wait = int(r.headers.get("Retry-After", 300))
                except ValueError:
                    wait = 300
                print(f"  {r.status_code} received, waiting {wait}s")
                self.sleep(wait)
                continue
            if r.status_code == 400:
                try:
                    msg = r.json().get("error", r.text[:300])
                except ValueError:
                    msg = r.text[:300]
                raise BadRequest(str(msg))
            r.raise_for_status()
            if "captcha" in r.text[:2000].lower() and "records" not in r.text[:200]:
                raise Refused("PlanIt sent a CAPTCHA page - stop and contact PlanIt")
            data = r.json()
            # PlanIt leaves out 'total' when nothing matches (e.g. a stale authority), so only
            # a reply without 'records' is treated as unexpected.
            if "records" not in data:
                snippet = r.text[:400].replace("\n", " ")
                raise Refused(f"unexpected reply from PlanIt (keys: {sorted(data)}): {snippet}")
            return data


def connect(path=DB_PATH):
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    wales.ensure_columns(db)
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


def base_params(sort):
    p = {"pg_sz": PAGE_SIZE, "compress": "on"}
    if USE_SELECT:
        p["select"] = ",".join(FIELDS)
        p["sort"] = sort
    return p


def page_through(db, client, params, label, index=0, reserve=0, save=None):
    """Fetch every page of one query from `index`. Returns (records seen, finished?).

    `save(next_index)` is called after each page is stored, so an interrupted query resumes at the
    right page. Raises Refused and BadRequest; OutOfRoom ends it quietly with finished=False.
    """
    run_id = db.execute("INSERT INTO runs (area_name) VALUES (?)", (label,)).lastrowid
    db.commit()
    seen, finished, status, message = 0, False, "ok", None
    try:
        while True:
            try:
                result = client.get({**params, "index": index}, reserve=reserve)
            except BadRequest as e:
                # PlanIt caps one reply at 1,000 kB: ask again with smaller pages.
                if params["pg_sz"] > 50 and any(w in str(e).lower() for w in ("kb", "size", "too large", "limit")):
                    params = {**params, "pg_sz": params["pg_sz"] // 2}
                    print(f"  {e} - trying pages of {params['pg_sz']}")
                    continue
                raise
            records = result.get("records", [])
            db.executemany(UPSERT, [to_row(r) for r in records])
            seen += len(records)
            total = result.get("total") or 0
            done = not records or result.get("to", -1) + 1 >= total
            index = None if done else result["to"] + 1
            if save:
                save(index)
            db.commit()
            print(f"  request {client.made}: {label}: {seen} records this run, {total} in the query")
            if done:
                finished = True
                break
    except OutOfRoom as e:
        status, message = "stopped", str(e)
        print(f"  stopped: {e}")
    except (Refused, BadRequest, requests.RequestException) as e:
        status, message = "error", str(e)
        print(f"  STOPPED: {e}")
        raise
    finally:
        db.execute("UPDATE runs SET finished_at=datetime('now'), records_seen=?, status=?, message=? "
                   "WHERE run_id=?", (seen, status, message, run_id))
        db.commit()
    return seen, finished


# ---- 1. nightly update ----

def update(db, client, days=UPDATE_DAYS, scope=SCOPE):
    """Records changed in the last `days` days, for all of Wales. Runs first and uses no reserve."""
    params = {**base_params("last_different,name"), "different": days}
    try:
        _, done = page_through(db, client, {**params, "auth": scope}, f"update:{scope}")
        return done
    except BadRequest as e:
        print(f"  PlanIt did not accept '{scope}' as one area ({e}); asking each authority instead")
    done = True
    for auth in wales.PLANIT_NAMES:
        try:
            _, ok = page_through(db, client, {**params, "auth": auth}, f"update:{auth}")
        except BadRequest as e:
            print(f"  {auth}: {e}")
            ok = True     # one authority's error does not stop the others
        if not ok:
            return False
        done = done and ok
    return done


# ---- 2. area check ----

def check_areas(db, client, reserve=SAFETY):
    wales_list = client.get({"region": "Wales", "pg_sz": 60, "compress": "on",
                             "select": "area_name,total,min_date,max_date,valid_locations,postcode_locations"},
                            url=AREAS, reserve=reserve)
    stale = client.get({"area_type": "stale", "pg_sz": 500, "compress": "on", "select": "area_name"},
                       url=AREAS, reserve=reserve)
    stale_names = {r.get("area_name") for r in stale.get("records", [])}
    rows = [(r["area_name"], r.get("total"), r.get("min_date"), r.get("max_date"), r.get("valid_locations"),
             r.get("postcode_locations"), 1 if r["area_name"] in stale_names else 0)
            for r in wales_list.get("records", []) if r.get("area_name")]
    db.executemany("INSERT INTO areas VALUES (?,?,?,?,?,?,?,datetime('now')) ON CONFLICT(area_name) DO UPDATE SET "
                   "total=excluded.total, min_date=excluded.min_date, max_date=excluded.max_date, "
                   "valid_locations=excluded.valid_locations, postcode_locations=excluded.postcode_locations, "
                   "stale=excluded.stale, checked_at=excluded.checked_at", rows)
    db.commit()
    return wales_list, sorted(n for n in stale_names if n in {r[0] for r in rows})


# ---- 3. backfill ----

def month_start(d):
    return d.replace(day=1)


def backfill(db, client, floor=BACKFILL_FROM, scope=SCOPE, today=None, reserve=SAFETY):
    """Fetch older applications for all of Wales, newest month first, with the requests left over.

    Returns a short progress line. Saves the cursor after every page.
    """
    today = today or client.now().astimezone(UK).date()
    row = db.execute("SELECT floor, done_to, win_end, next_index, mode, auth_pos, finished FROM backfill "
                     "WHERE scope=?", (scope,)).fetchone()
    if row is None:
        db.execute("INSERT INTO backfill (scope, floor, win_end) VALUES (?,?,?)", (scope, floor, today.isoformat()))
        db.commit()
        row = (floor, None, today.isoformat(), 0, "region", 0, 0)
    old_floor, done_to, win_end, index, mode, pos, finished = row
    if floor != old_floor:
        # The floor was changed (e.g. BACKFILL_FROM moved earlier): keep going from where we are.
        db.execute("UPDATE backfill SET floor=?, finished=0 WHERE scope=?", (floor, scope))
        db.commit()
        finished = 0
    if finished and date.fromisoformat(done_to or win_end) <= date.fromisoformat(floor):
        return f"backfill complete back to {floor}"
    params0 = base_params("start_date,name")
    while True:
        end = date.fromisoformat(win_end)
        if end < date.fromisoformat(floor):
            db.execute("UPDATE backfill SET finished=1, updated_at=datetime('now') WHERE scope=?", (scope,))
            db.commit()
            return f"backfill complete back to {floor}"
        start = max(month_start(end), date.fromisoformat(floor))
        auth = scope if mode == "region" else wales.PLANIT_NAMES[pos]
        params = {**params0, "auth": auth, "start_date": start.isoformat(), "end_date": end.isoformat()}

        def save(next_index):
            db.execute("UPDATE backfill SET next_index=?, requests=requests+1, updated_at=datetime('now') "
                       "WHERE scope=?", (next_index or 0, scope))

        try:
            seen, done = page_through(db, client, params, f"backfill:{auth} {start}..{end}", index=index,
                                      reserve=reserve, save=save)
        except BadRequest as e:
            if mode == "region" and index == 0:
                print(f"  PlanIt did not accept '{scope}' for the backfill ({e}); switching to one query per authority")
                mode, pos = "authorities", 0
                db.execute("UPDATE backfill SET mode=?, auth_pos=0, next_index=0 WHERE scope=?", (mode, scope))
                db.commit()
                continue
            print(f"  {auth}: {e}; skipping this authority for this month")
            seen, done = 0, True
        db.execute("UPDATE backfill SET records=records+? WHERE scope=?", (seen, scope))
        db.commit()
        if not done:
            return f"backfill paused in {start:%B %Y} ({auth}, next index {db.execute('SELECT next_index FROM backfill WHERE scope=?', (scope,)).fetchone()[0]})"
        index = 0
        if mode == "authorities" and pos + 1 < len(wales.PLANIT_NAMES):
            pos += 1          # same month, next authority
        else:
            pos = 0
            done_to, win_end = start.isoformat(), (start - timedelta(days=1)).isoformat()
        db.execute("UPDATE backfill SET done_to=COALESCE(?, done_to), win_end=?, next_index=0, auth_pos=?, "
                   "updated_at=datetime('now') WHERE scope=?",
                   (done_to if pos == 0 else None, win_end, pos, scope))
        db.commit()


# ---- command line ----

def nightly(db, client, days, backfill_on, floor, per_night=BACKFILL_PER_NIGHT):
    print(f"Update: applications changed in the last {days} days, all of Wales")
    update_done = update(db, client, days=days)
    if not update_done:
        print("The update did not finish tonight; no area check or backfill.")
        return False
    try:
        _, stale = check_areas(db, client)
        print("Stale in Wales:", stale or "none")
    except (OutOfRoom, BadRequest) as e:
        print(f"Area check skipped: {e}")
    if backfill_on:
        # Leave unused whatever is beyond tonight's backfill share (and always the 10 spare).
        reserve = max(SAFETY, client.max - client.made - max(0, per_night))
        print(f"Backfill: all of Wales, newest month first, back to {floor}, "
              f"up to {max(0, client.max - client.made - reserve)} requests tonight")
        try:
            print(backfill(db, client, floor=floor, reserve=reserve))
        except BadRequest as e:
            print(f"Backfill stopped: {e}")
    else:
        print("Backfill is switched off (BACKFILL=off).")
    print(f"{client.made} requests used tonight (cap {client.max}).")
    return True


def areas_report(client, out="areas_wales.json"):
    """Two requests: Welsh planning areas with counts and dates, then PlanIt's stale list."""
    db = connect()
    wales_list, stale = check_areas(db, client, reserve=0)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"wales": wales_list, "stale_in_wales": stale}, f, indent=1, ensure_ascii=False)
    for r in wales_list.get("records", []):
        print(json.dumps(r, ensure_ascii=False))
    print("Stale in Wales:", stale or "none")
    print(f"Saved to {out}")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--nightly", action="store_true", help="update, area check, then backfill (the nightly job)")
    p.add_argument("--backfill", choices=["on", "off"], default=os.environ.get("BACKFILL", "on").strip() or "on")
    p.add_argument("--backfill-from", default=BACKFILL_FROM)
    p.add_argument("--backfill-per-night", type=int, default=BACKFILL_PER_NIGHT,
                   help="most requests the backfill may use tonight (default 40)")
    p.add_argument("--max-minutes", type=int, default=int(os.environ.get("MAX_MINUTES", "0") or 0),
                   help="stop asking PlanIt after this many minutes (keeps inside the job's time limit)")
    p.add_argument("--auth", help="one-off: PlanIt area name, or several separated by commas")
    p.add_argument("--days", type=int, default=UPDATE_DAYS)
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
    client = Client(max_minutes=a.max_minutes or None)
    if not in_window(client.now()):
        sys.exit("PlanIt asks for automated requests only between 18:00 and 06:00 UK time. Try again tonight.")
    try:
        if a.areas:
            return areas_report(client)
        db = connect()
        if a.nightly or not a.auth:
            ok = nightly(db, client, a.days, a.backfill == "on", a.backfill_from, a.backfill_per_night)
        else:
            filters = ({k: v for k, v in (("start_date", a.start), ("end_date", a.end)) if v}
                       if (a.start or a.end) else {"different": a.days})
            ok = True
            for auth in [x.strip() for x in a.auth.split(",") if x.strip()]:
                print(f"Collecting {auth} with {filters}")
                try:
                    _, done = page_through(db, client, {**base_params("start_date,name"), "auth": auth, **filters}, auth)
                except BadRequest as e:
                    print(f"  {auth}: {e}")
                    done = False
                ok = ok and done
        n = wales.assign_slugs(db)
        print(f"{n} new page addresses (slugs) assigned.")
    except Refused as e:
        print(f"STOPPED: {e}")
        sys.exit(2)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
