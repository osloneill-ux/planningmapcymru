"""Tests for planit_update.py against a pretend PlanIt. No request ever leaves this computer.

Run with:  python -m unittest discover -s test -p "test_*.py"
"""
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.setdefault("PLANIT_CONTACT", "test@example.org")
import planit_update as pu  # noqa: E402
import wales  # noqa: E402

UK = pu.UK


class Clock:
    def __init__(self, start):
        self.t = start

    def now(self):
        return self.t

    def sleep(self, s):
        self.t += timedelta(seconds=s)


class FakeResponse:
    def __init__(self, status, data=None, text=None, headers=None):
        self.status_code, self._data, self.headers = status, data, headers or {}
        self.text = text if text is not None else ("" if data is None else str(data)[:3000])

    def json(self):
        return self._data

    def raise_for_status(self):
        if self.status_code >= 400:
            raise pu.requests.HTTPError(str(self.status_code))


class FakePlanIt:
    """Enough of PlanIt's /api/applics/json and /api/areas/json for the collector."""

    def __init__(self, clock, records, region_ok=True, fail=None, max_bytes=None):
        self.clock, self.records, self.region_ok, self.fail = clock, records, region_ok, fail or {}
        self.calls = []          # (time, url, params)
        self.headers = {}
        self.max_bytes = max_bytes

    def get(self, url, params=None, timeout=None):
        self.calls.append((self.clock.now(), url, dict(params)))
        n = len(self.calls)
        if n in self.fail:
            return self.fail[n]
        self.clock.sleep(2)     # PlanIt takes a moment to answer
        if url == pu.AREAS:
            if params.get("area_type") == "stale":
                return FakeResponse(200, {"records": [{"area_name": "Ceredigion"}, {"area_name": "Leeds"}], "total": 2})
            return FakeResponse(200, {"records": [{"area_name": a, "total": 10, "min_date": "1999-01-01",
                                                   "max_date": "2026-12-01"} for a in wales.PLANIT_NAMES]})
        auth = params["auth"]
        if auth == "Wales" and not self.region_ok:
            return FakeResponse(400, {"error": "Unknown area: Wales"})
        recs = [r for r in self.records if auth == "Wales" or r["area_name"] == auth]
        if "different" in params:
            since = (self.clock.now().date() - timedelta(days=int(params["different"]))).isoformat()
            recs = [r for r in recs if r["last_different"] >= since]
        else:
            if "start_date" in params:
                recs = [r for r in recs if r["start_date"] >= params["start_date"]]
            if "end_date" in params:
                recs = [r for r in recs if r["start_date"] <= params["end_date"]]
        recs.sort(key=lambda r: (r["start_date"], r["name"]))
        if self.max_bytes and params["pg_sz"] * 700 > self.max_bytes:
            return FakeResponse(400, {"error": "Content size exceeds 1000kB limit"})
        i, sz = int(params.get("index", 0)), int(params["pg_sz"])
        page = recs[i:i + sz]
        out = {"records": page, "from": i, "to": i + len(page) - 1}
        if recs:
            out["total"] = len(recs)
        return FakeResponse(200, out)


def make_records(start, end, per_day, areas=("Powys", "Cardiff", "Gwynedd"), recent=None):
    recs, d, k = [], start, 0
    while d <= end:
        for j in range(per_day):
            a = areas[(k + j) % len(areas)]
            k += 1
            recs.append({"name": f"{a}/X/{k}", "area_name": a, "uid": f"X/{k}", "start_date": d.isoformat(),
                         "last_different": (recent if recent and d > end - timedelta(days=5) else d).isoformat(),
                         "description": "Test", "location_x": -3.4, "location_y": 52.3, "url": "https://example.org"})
        d += timedelta(days=1)
    return recs


def night(hour=20, minute=30, day=date(2026, 12, 10)):
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=UK)


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = pu.connect(os.path.join(self.tmp, "t.db"))
        self.old_page = pu.PAGE_SIZE
        pu.PAGE_SIZE = 100

    def tearDown(self):
        pu.PAGE_SIZE = self.old_page

    def client(self, fake, clock, **kw):
        return pu.Client(session=fake, now=clock.now, sleep=clock.sleep, **kw)


class TestOrderAndBudget(Base):
    def test_update_runs_first_then_areas_then_backfill(self):
        clock = Clock(night())
        recs = make_records(date(2024, 1, 1), date(2026, 12, 10), 3, recent=date(2026, 12, 9))
        fake = FakePlanIt(clock, recs)
        c = self.client(fake, clock)
        pu.nightly(self.db, c, 3, True, "2024-01-01")
        kinds = ["update" if "different" in p else "areas" if u == pu.AREAS else "backfill" for _, u, p in fake.calls]
        first_backfill = kinds.index("backfill")
        self.assertEqual(kinds[0], "update")
        self.assertTrue(all(k == "update" for k in kinds[:kinds.index("areas")]))
        self.assertTrue(all(k == "backfill" for k in kinds[first_backfill:]))
        self.assertEqual(kinds.count("areas"), 2)

    def test_budget_never_exceeded_and_backfill_keeps_a_margin(self):
        clock = Clock(night(18, 5))
        recs = make_records(date(2015, 1, 1), date(2026, 12, 10), 20)
        fake = FakePlanIt(clock, recs)
        c = self.client(fake, clock)
        pu.nightly(self.db, c, 3, True, "2015-01-01", per_night=1000)
        self.assertLessEqual(len(fake.calls), pu.MAX_REQUESTS - pu.SAFETY)
        self.assertEqual(len(fake.calls), c.made)
        self.assertGreater(len(fake.calls), 200)       # it does use the spare requests

    def test_slow_backfill_by_default(self):
        clock = Clock(night(18, 5))
        fake = FakePlanIt(clock, make_records(date(2015, 1, 1), date(2026, 12, 10), 20))
        c = self.client(fake, clock)
        pu.nightly(self.db, c, 3, True, "2015-01-01")
        backfill = [p for _, u, p in fake.calls if "different" not in p and u != pu.AREAS]
        self.assertEqual(len(backfill), pu.BACKFILL_PER_NIGHT)     # 40 tonight, not everything left
        self.assertLess(c.made, 100)
        # Newest first: tonight's records are the most recent months.
        oldest = self.db.execute("SELECT min(start_date) FROM applications").fetchone()[0]
        self.assertGreater(oldest, "2024-01-01")

    def test_cap_cannot_be_raised(self):
        clock = Clock(night())
        c = self.client(FakePlanIt(clock, []), clock, max_requests=1000)
        self.assertEqual(c.max, 250)

    def test_update_gets_the_whole_budget_if_it_needs_it(self):
        clock = Clock(night(18, 5))
        recs = make_records(date(2026, 1, 1), date(2026, 12, 10), 200, recent=date(2026, 12, 10))
        for r in recs:
            r["last_different"] = "2026-12-10"
        fake = FakePlanIt(clock, recs)
        c = self.client(fake, clock)
        ok = pu.nightly(self.db, c, 3, True, "2015-01-01")
        self.assertFalse(ok)
        self.assertEqual(len(fake.calls), 250)
        self.assertTrue(all("different" in p for _, _, p in fake.calls))

    def test_sixty_seconds_between_requests(self):
        clock = Clock(night())
        fake = FakePlanIt(clock, make_records(date(2025, 1, 1), date(2026, 12, 10), 5))
        pu.nightly(self.db, self.client(fake, clock, max_requests=30), 3, True, "2025-01-01")
        gaps = [(b[0] - a[0]).total_seconds() for a, b in zip(fake.calls, fake.calls[1:])]
        self.assertTrue(all(g >= 60 for g in gaps), min(gaps))


class TestTime(Base):
    def test_no_requests_outside_the_window(self):
        clock = Clock(night(14, 0))
        fake = FakePlanIt(clock, make_records(date(2026, 1, 1), date(2026, 12, 10), 2))
        ok = pu.nightly(self.db, self.client(fake, clock), 3, True, "2026-01-01")
        self.assertFalse(ok)
        self.assertEqual(fake.calls, [])

    def test_stops_before_six_in_the_morning(self):
        clock = Clock(datetime(2026, 12, 11, 3, 0, tzinfo=UK))
        fake = FakePlanIt(clock, make_records(date(2015, 1, 1), date(2026, 12, 10), 20))
        c = self.client(fake, clock)
        pu.nightly(self.db, c, 3, True, "2015-01-01", per_night=1000)
        last = fake.calls[-1][0]
        self.assertLess(last, datetime(2026, 12, 11, 6, 0, tzinfo=UK) - timedelta(minutes=pu.STOP_MARGIN))
        self.assertLess(len(fake.calls), 150)       # about 2.5 hours of requests, not 250
        self.assertGreater(len(fake.calls), 100)

    def test_job_time_limit(self):
        clock = Clock(night(19, 0))
        fake = FakePlanIt(clock, make_records(date(2015, 1, 1), date(2026, 12, 10), 20))
        pu.nightly(self.db, self.client(fake, clock, max_minutes=30), 3, True, "2015-01-01")
        self.assertLessEqual((fake.calls[-1][0] - fake.calls[0][0]).total_seconds(), 30 * 60)

    def test_summer_time(self):
        # 05:27 BST is inside the window but too close to 06:00 for another request.
        clock = Clock(datetime(2026, 7, 1, 5, 27, tzinfo=UK))
        c = self.client(FakePlanIt(clock, []), clock)
        self.assertIsNotNone(c.room())


class TestCursor(Base):
    def test_resumes_where_it_stopped_and_covers_every_month(self):
        floor, today = date(2023, 1, 1), date(2026, 12, 10)
        recs = make_records(floor - timedelta(days=60), today, 9)
        clock = Clock(night(day=today))
        nights = 0
        while True:
            nights += 1
            fake = FakePlanIt(clock, recs)
            c = self.client(fake, clock, max_requests=40)
            msg = pu.backfill(self.db, c, floor=floor.isoformat(), today=today)
            if "complete" in msg:
                break
            # Each night after the first starts with the month (and page) the last one stopped in.
            clock.t += timedelta(days=1)
            self.assertLess(nights, 50)
        have = {r[0] for r in self.db.execute("SELECT name FROM applications")}
        want = {r["name"] for r in recs if r["start_date"] >= floor.isoformat()}
        self.assertEqual(want - have, set())
        self.assertFalse(any(r["start_date"] < floor.isoformat() and r["name"] in have for r in recs))
        row = self.db.execute("SELECT done_to, finished FROM backfill").fetchone()
        self.assertEqual(row, (floor.isoformat(), 1))
        self.assertGreater(nights, 2)

    def test_newest_month_first_for_all_of_wales(self):
        clock = Clock(night())
        fake = FakePlanIt(clock, make_records(date(2026, 1, 1), date(2026, 12, 10), 2))
        pu.backfill(self.db, self.client(fake, clock, max_requests=15), floor="2026-01-01", today=date(2026, 12, 10))
        windows = [(p["start_date"], p["end_date"]) for _, _, p in fake.calls]
        self.assertEqual(windows[0], ("2026-12-01", "2026-12-10"))
        self.assertEqual(windows[1], ("2026-11-01", "2026-11-30"))
        self.assertTrue(all(p["auth"] == "Wales" for _, _, p in fake.calls))
        self.assertEqual(windows, sorted(windows, reverse=True))

    def test_cursor_saved_mid_month(self):
        clock = Clock(night())
        fake = FakePlanIt(clock, make_records(date(2026, 11, 1), date(2026, 11, 30), 20))
        pu.backfill(self.db, self.client(fake, clock, max_requests=13), floor="2026-01-01", today=date(2026, 11, 30))
        idx, win_end = self.db.execute("SELECT next_index, win_end FROM backfill").fetchone()
        self.assertEqual((idx, win_end), (300, "2026-11-30"))
        fake2 = FakePlanIt(clock, fake.records)
        clock.t += timedelta(days=1)
        pu.backfill(self.db, self.client(fake2, clock, max_requests=20), floor="2026-01-01", today=date(2026, 12, 1))
        self.assertEqual(fake2.calls[0][2]["index"], 300)
        self.assertEqual(fake2.calls[0][2]["start_date"], "2026-11-01")

    def test_falls_back_to_one_query_per_authority(self):
        clock = Clock(night())
        fake = FakePlanIt(clock, make_records(date(2026, 10, 1), date(2026, 12, 10), 2), region_ok=False)
        pu.backfill(self.db, self.client(fake, clock, max_requests=60), floor="2026-11-01", today=date(2026, 12, 10))
        auths = [p["auth"] for _, _, p in fake.calls]
        self.assertEqual(auths[0], "Wales")
        self.assertEqual(auths[1:26], wales.PLANIT_NAMES)
        self.assertEqual(self.db.execute("SELECT mode FROM backfill").fetchone()[0], "authorities")
        self.assertEqual({p["start_date"] for _, _, p in fake.calls[1:26]}, {"2026-12-01"})

    def test_smaller_pages_when_reply_too_big(self):
        clock = Clock(night())
        pu.PAGE_SIZE = 400
        fake = FakePlanIt(clock, make_records(date(2026, 12, 1), date(2026, 12, 10), 3), max_bytes=150_000)
        pu.backfill(self.db, self.client(fake, clock, max_requests=20), floor="2026-12-01", today=date(2026, 12, 10))
        self.assertEqual([p["pg_sz"] for _, _, p in fake.calls[:3]], [400, 200, 200][:len(fake.calls[:3])])
        self.assertEqual(self.db.execute("SELECT count(*) FROM applications").fetchone()[0], 30)


class TestRefusal(Base):
    def refuse(self, fail):
        clock = Clock(night())
        fake = FakePlanIt(clock, make_records(date(2026, 12, 1), date(2026, 12, 10), 30, recent=date(2026, 12, 9)), fail=fail)
        return fake, lambda: pu.nightly(self.db, self.client(fake, clock), 3, False, "2026-01-01")

    def test_temporary_403_after_a_429_is_retried_with_a_wait(self):
        r403 = FakeResponse(403, {}, text="Forbidden")
        fake, run = self.refuse({2: FakeResponse(429, {}, headers={"Retry-After": "120"}), 3: r403, 4: r403})
        run()
        times, params = [c[0] for c in fake.calls], [c[2] for c in fake.calls]
        self.assertGreaterEqual((times[3] - times[2]).total_seconds(), 300)
        self.assertGreaterEqual((times[4] - times[3]).total_seconds(), 300)
        self.assertEqual(params[1], params[4])         # the same page again, so nothing is skipped

    def test_repeated_403_stops(self):
        fake, run = self.refuse({n: FakeResponse(403, {}, text="Forbidden") for n in range(2, 9)})
        self.assertRaises(pu.Refused, run)
        self.assertEqual(len(fake.calls), 2 + pu.RETRIES_403)

    def test_403_with_a_captcha_stops_at_once(self):
        fake, run = self.refuse({2: FakeResponse(403, {}, text="<html>Captcha</html>")})
        self.assertRaises(pu.Refused, run)
        self.assertEqual(len(fake.calls), 2)

    def test_repeated_429_stops(self):
        clock = Clock(night())
        r429 = FakeResponse(429, {}, text="slow down", headers={"Retry-After": "120"})
        fake = FakePlanIt(clock, [], fail={1: r429, 2: r429})
        with self.assertRaises(pu.Refused):
            pu.nightly(self.db, self.client(fake, clock), 3, True, "2026-01-01")
        self.assertEqual(len(fake.calls), 2)

    def test_stale_areas_saved(self):
        clock = Clock(night())
        fake = FakePlanIt(clock, [])
        pu.nightly(self.db, self.client(fake, clock), 3, False, "2026-01-01")
        stale = [r[0] for r in self.db.execute("SELECT area_name FROM areas WHERE stale=1")]
        self.assertEqual(stale, ["Ceredigion"])
        self.assertFalse(any(p.get("start_date") for _, _, p in fake.calls))   # backfill off


class TestSlugs(Base):
    def test_stable_unique_slugs(self):
        clock = Clock(night())
        recs = [{"name": "Powys/P/26/1", "area_name": "Powys", "uid": "P/26/1", "start_date": "2026-12-01", "last_different": "2026-12-01"},
                {"name": "Powys/P-26-1", "area_name": "Powys", "uid": "P-26-1", "start_date": "2026-12-01", "last_different": "2026-12-01"},
                {"name": "Cardiff/P/26/1", "area_name": "Cardiff", "uid": "P/26/1", "start_date": "2026-12-01", "last_different": "2026-12-01"},
                {"name": "Cardiff/2019", "area_name": "Cardiff", "uid": "2019", "start_date": "2026-12-01", "last_different": "2026-12-01"}]
        pu.backfill(self.db, self.client(FakePlanIt(clock, recs), clock, max_requests=14), floor="2026-12-01", today=date(2026, 12, 10))
        wales.assign_slugs(self.db)
        got = dict(self.db.execute("SELECT name, slug FROM applications"))
        pair = sorted([got["Powys/P/26/1"], got["Powys/P-26-1"]])
        self.assertEqual(pair[0], "p-26-1")
        self.assertTrue(pair[1].startswith("p-26-1-"))
        self.assertEqual(got["Cardiff/P/26/1"], "p-26-1")
        self.assertNotEqual(got["Cardiff/2019"], "2019")
        before = dict(got)
        wales.assign_slugs(self.db)
        self.assertEqual(dict(self.db.execute("SELECT name, slug FROM applications")), before)


if __name__ == "__main__":
    unittest.main()
