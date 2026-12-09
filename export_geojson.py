"""Export planning.db to applications.geojson and data.js in the current folder.

  cd site && python ../export_geojson.py --db ../planning.db --days 365
"""
import argparse, json, sqlite3
from datetime import date, timedelta

STATE = {"Undecided": "Undecided", "Permitted": "Permitted", "Conditions": "Permitted",
         "Rejected": "Rejected", "Withdrawn": "Withdrawn"}      # anything else -> "Other"
COMMENT_DAYS = 21      # indicative; used only when no consultation end date is published


def parse(d):
    try:
        return date.fromisoformat(d[:10])
    except (TypeError, ValueError):
        return None


def export(db_path, out, days, auth):
    db = sqlite3.connect(db_path)
    db.row_factory = sqlite3.Row
    sql = "SELECT rowid AS id, * FROM applications WHERE (start_date >= ? OR start_date IS NULL)"
    args = [(date.today() - timedelta(days=days)).isoformat()]
    if auth:
        sql += " AND area_name = ?"
        args.append(auth)
    today, feats, no_loc = date.today(), [], 0
    for r in db.execute(sql + " ORDER BY start_date DESC", args):
        if r["lat"] is None or r["lng"] is None:
            no_loc += 1
            continue
        state = STATE.get(r["app_state"], "Other")
        start, close = parse(r["start_date"]), parse(r["consulted_date"])
        estimated = False
        if close is None and start:
            close, estimated = start + timedelta(days=COMMENT_DAYS), True
        feats.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(r["lng"], 6), round(r["lat"], 6)]},
            "properties": {
                "id": r["id"], "name": r["name"], "ref": r["reference"] or r["uid"] or "",
                "desc": r["description"] or "", "address": r["address"] or "",
                "town": r["community"] or r["postcode"] or "", "auth": r["area_name"],
                "type": r["app_type"] or "", "state": state, "size": r["app_size"] or "Small",
                "start": r["start_date"] or "", "close": close.isoformat() if close else "",
                "close_estimated": estimated,
                "open": 1 if (state == "Undecided" and close and close >= today) else 0,
                "url": r["council_url"] or ""}})
    last = db.execute("SELECT max(finished_at) FROM runs WHERE status='ok'").fetchone()[0]
    fc = {"type": "FeatureCollection", "generated": today.isoformat(), "last_ok_run": last,
          "without_location": no_loc, "features": feats}
    if not feats:
        # Never replace the live map with an empty one (e.g. after a failed or empty first run).
        print(f"Nothing to export ({no_loc} without location); existing map data left unchanged.")
        return
    text = json.dumps(fc, ensure_ascii=False, separators=(",", ":"))
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    with open("data.js", "w", encoding="utf-8") as f:
        f.write("const DATA = " + text + ";\n")
    print(f"{len(feats)} exported, {no_loc} skipped (no location), {len(text) / 1024:.0f} kB")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--db", default="planning.db")
    p.add_argument("--out", default="applications.geojson")
    p.add_argument("--days", type=int, default=365)
    p.add_argument("--auth")
    a = p.parse_args()
    export(a.db, a.out, a.days, a.auth)
