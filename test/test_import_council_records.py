"""Tests for import_council_records.py: PlanIt always wins, our own copies are refreshed."""
import json, os, sqlite3, sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import import_council_records as icr  # noqa: E402
import planit_update as pu  # noqa: E402
import wales  # noqa: E402


def rec(ref, desc="Extension", **kw):
    r = {"name": f"Gwynedd/{ref}", "area_name": "Gwynedd", "uid": ref, "reference": ref, "address": "1 Stryd Fawr",
         "postcode": "LL55 1AA", "description": desc, "app_type": "Full", "app_state": "Undecided",
         "start_date": "2026-12-01", "lat": 53.1, "lng": -4.2, "council_url": "https://example.gov.wales/a",
         "source": "council-register", "collected": "2026-12-10"}
    r.update(kw)
    return r


class ImportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmp.name, "planning.db")
        self.dir = os.path.join(self.tmp.name, "council_records")
        os.mkdir(self.dir)
        pu.connect(self.db_path).close()

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, name, records):
        with open(os.path.join(self.dir, name), "w", encoding="utf-8") as f:
            json.dump(records, f)

    def rows(self):
        db = sqlite3.connect(self.db_path)
        return {r[0]: r[1:] for r in db.execute("SELECT name, description, json_extract(raw_json, '$.source'), last_different FROM applications")}

    def test_adds_and_refreshes_own_records(self):
        self.write("a.json", [rec("C26/0001"), rec("C26/0002")])
        self.assertEqual(icr.main(self.db_path, self.dir), (2, 0, 0))
        self.write("a.json", [rec("C26/0001", desc="Extension (amended)", collected="2026-12-11"), rec("C26/0002")])
        icr.main(self.db_path, self.dir)
        r = self.rows()["Gwynedd/C26/0001"]
        self.assertEqual(r, ("Extension (amended)", "council-register", "2026-12-11"))

    def test_planit_wins(self):
        db = pu.connect(self.db_path)
        planit = {"name": "Gwynedd/C26/0001", "area_name": "Gwynedd", "uid": "C26/0001", "description": "From PlanIt",
                  "start_date": "2026-12-01", "location_x": -4.2, "location_y": 53.1}
        db.execute(pu.UPSERT, pu.to_row(planit)); db.commit()
        self.write("a.json", [rec("C26/0001", desc="From the register")])
        self.assertEqual(icr.main(self.db_path, self.dir), (0, 1, 0))
        self.assertEqual(self.rows()["Gwynedd/C26/0001"][0], "From PlanIt")
        # And when PlanIt later sends an application we copied, PlanIt's copy replaces ours.
        self.write("a.json", [rec("C26/0002", desc="From the register")])
        icr.main(self.db_path, self.dir)
        db.execute(pu.UPSERT, pu.to_row(dict(planit, name="Gwynedd/C26/0002", uid="C26/0002"))); db.commit()
        self.assertEqual(self.rows()["Gwynedd/C26/0002"][:2], ("From PlanIt", None))

    def test_skips_records_that_are_not_ours(self):
        self.write("a.json", [rec("C26/0003", area_name="Somerset"), dict(rec("C26/0004"), source="other")])
        self.assertEqual(icr.main(self.db_path, self.dir), (0, 0, 2))

    def test_register_dates_change_the_stale_note(self):
        self.write("a.json", [rec("C26/0001", start_date="2026-12-08")])
        icr.main(self.db_path, self.dir)
        db = sqlite3.connect(self.db_path)
        areas = wales.with_register({"Gwynedd": {"stale": True, "max_date": "2026-07-02"},
                                     "Powys": {"stale": False, "max_date": "2026-12-09"}}, wales.register_info(db))
        self.assertEqual((areas["Gwynedd"]["reg_latest"], areas["Gwynedd"]["reg_collected"]), ("2026-12-08", "2026-12-10"))
        self.assertNotIn("reg_latest", areas["Powys"])


if __name__ == "__main__":
    unittest.main()
