"""Add applications collected from council registers to planning.db.

Some councils' registers stopped reaching PlanIt (Ceredigion, Gwynedd, Denbighshire and
Blaenau Gwent moved to new systems). Their recent applications were collected by hand,
without personal names, into data/council_records/*.json. This script adds them to
planning.db in the same shape PlanIt uses, so the map, the pages and the sitemap treat
them like any other record.

PlanIt always wins: a record PlanIt has supplied is never overwritten, and when PlanIt
later supplies an application with the same name, its copy replaces ours.

  python import_council_records.py            # uses ./planning.db
  python import_council_records.py --db other.db

The nightly workflow runs it after planit_update.py and before export_geojson.py. To add a new
file, see "Council register records" in HANDOFF.md.
"""
import argparse, glob, json, os, sqlite3

import wales

COLS = ["name", "area_name", "uid", "reference", "address", "postcode", "description",
        "app_type", "app_state", "app_size", "start_date", "consulted_date", "decided_date",
        "community", "ward_name", "lat", "lng", "council_url", "last_changed", "last_different", "raw_json"]
UPSERT = (f"INSERT INTO applications ({', '.join(COLS)}) VALUES ({', '.join(':' + c for c in COLS)}) "
          "ON CONFLICT(name) DO UPDATE SET "
          + ", ".join(f"{c}=excluded.{c}" for c in COLS if c != "name")
          + ", last_updated=datetime('now') "
          # Only refresh rows that came from this importer; never touch PlanIt's rows.
          "WHERE json_extract(applications.raw_json, '$.source') = 'council-register'")


def main(db_path, folder):
    db = sqlite3.connect(db_path)
    wales.ensure_columns(db)
    files = sorted(glob.glob(os.path.join(folder, "*.json")))
    added = kept = skipped = 0
    for f in files:
        with open(f, encoding="utf-8") as fh:
            records = json.load(fh)
        for rec in records:
            # Only Welsh authorities, only records marked as from a council register, with a name.
            if rec.get("area_name") not in wales.AUTH or rec.get("source") != "council-register" or not rec.get("name"):
                skipped += 1
                continue
            row = {c: rec.get(c) for c in COLS}
            row["last_changed"] = rec.get("collected")
            row["last_different"] = rec.get("collected")       # the sitemap's "last changed" date
            row["raw_json"] = json.dumps(rec, ensure_ascii=False)
            before = db.total_changes
            db.execute(UPSERT, row)
            added += db.total_changes > before
            kept += db.total_changes == before
    db.commit()
    db.close()
    print(f"council records: {added} added or refreshed, {kept} left as PlanIt has them, "
          f"{skipped} skipped, from {len(files)} file(s)")
    return added, kept, skipped


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--db", default="planning.db")
    p.add_argument("--dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "council_records"))
    a = p.parse_args()
    main(a.db, a.dir)
