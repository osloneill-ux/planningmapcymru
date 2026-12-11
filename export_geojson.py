"""Export the map's light data file from planning.db: site/data.js and site/applications.geojson.

  cd site && python ../export_geojson.py --db ../planning.db --days 365

The map loads this file in full, so it holds only what the map needs: applications received in the
last `--days` days (365 by default), plus ones still undecided from the year before, with the fields
the list and the card use. Older applications are not in it; they have their own pages
(see build_pages.py and worker/pages.js), and the map can still open one from a link (?app=...).
applications.geojson is the same data; the Worker's email updates read it.
"""
import argparse, json, sqlite3
from datetime import date, timedelta

import wales

DESC_MAX = 300        # characters of description kept for the map card (the full text is on its page)


def props(r, today):
    """Map properties for one database row (shared with build_pages.py)."""
    state = wales.state_of(r["app_state"], r["decided_date"], r["area_name"])
    close, estimated = wales.closing(r["start_date"], r["consulted_date"])
    a = wales.AUTH.get(r["area_name"])
    desc = r["description"] or ""
    return {
        "id": r["id"], "name": r["name"], "ref": r["reference"] or r["uid"] or "",
        "desc": desc if len(desc) <= DESC_MAX else desc[:DESC_MAX - 1].rstrip() + "…",
        "address": r["address"] or "", "town": wales.norm_town(r["community"]) or r["postcode"] or "",
        "auth": r["area_name"], "type": r["app_type"] if r["app_type"] in wales.TYPES else "Other", "state": state,
        "start": r["start_date"] or "", "close": close.isoformat() if close else "",
        "close_estimated": estimated,
        "open": 1 if (state == "Undecided" and close and close >= today) else 0,
        "url": r["council_url"] or "",
        "page": f"{a['slug']}/applications/{r['slug']}" if a and r["slug"] else ""}


def light(p):
    """The map file's copy: the page address shortened to the slug (the map adds the council part
    from "areas"), PlanIt's name left out when it is just council/reference, and flags left out
    when they are false."""
    q = {k: v for k, v in p.items() if k != "page"}
    q["s"] = p["page"].rsplit("/", 1)[-1] if p["page"] else ""
    if q["name"] == f'{q["auth"]}/{q["ref"]}':
        del q["name"]                      # the map puts it back from the council and reference
    for k in ("open", "close_estimated"):
        if not q[k]:
            del q[k]
    return q


def areas_info(db):
    out = {}
    have = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    rows = {r["area_name"]: r for r in db.execute("SELECT * FROM areas")} if "areas" in have else {}
    for name, a in wales.AUTH.items():
        r = rows.get(name)
        out[name] = {"slug": a["slug"], "en": a["en"], "cy": a["cy"],
                     "max_date": (r["max_date"] if r else None), "stale": bool(r and r["stale"])}
    wales.with_register(out, wales.register_info(db))     # adds reg_latest and reg_collected
    return out


def export(db_path, out, days, auth=None):
    db = sqlite3.connect(db_path)
    db.row_factory = sqlite3.Row
    wales.assign_slugs(db)
    today = date.today()
    since, undecided_since = (today - timedelta(days=days)).isoformat(), (today - timedelta(days=days * 2)).isoformat()
    sql = ("SELECT rowid AS id, * FROM applications WHERE (start_date >= ? OR start_date IS NULL "
           "OR (app_state = 'Undecided' AND start_date >= ?))")
    args = [since, undecided_since]
    if auth:
        sql += " AND area_name = ?"
        args.append(auth)
    feats, no_loc = [], 0
    for r in db.execute(sql + " ORDER BY start_date DESC", args):
        if r["area_name"] not in wales.AUTH:
            continue
        if r["lat"] is None or r["lng"] is None:
            no_loc += 1
            continue
        feats.append({"type": "Feature",
                      "geometry": {"type": "Point", "coordinates": [round(r["lng"], 5), round(r["lat"], 5)]},
                      "properties": light(props(r, today))})
    last = db.execute("SELECT max(finished_at) FROM runs WHERE status='ok'").fetchone()[0]
    fc = {"type": "FeatureCollection", "generated": today.isoformat(), "last_ok_run": last,
          "without_location": no_loc, "areas": areas_info(db), "features": feats}
    if not feats:
        # Never replace the live map with an empty one (e.g. after a failed or empty first run).
        print(f"Nothing to export ({no_loc} without location); existing map data left unchanged.")
        return
    text = json.dumps(fc, ensure_ascii=False, separators=(",", ":"))
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    with open("data.js", "w", encoding="utf-8") as f:
        f.write("const DATA = " + text + ";\n")
    print(f"{len(feats)} exported, {no_loc} skipped (no location), {len(text.encode()) / 1024:.0f} kB")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--db", default="planning.db")
    p.add_argument("--out", default="applications.geojson")
    p.add_argument("--days", type=int, default=365)
    p.add_argument("--auth")
    a = p.parse_args()
    export(a.db, a.out, a.days, a.auth)
