"""Make a Wales-sized test database from the real Powys records, to measure sizes and run times.

    python3 dev/make_synthetic.py OUT.db [--since 2015-01-01] [--scale 1.0]

Each of the 25 Welsh planning authorities gets about as many records as PlanIt holds for it
(counted in December 2026), spread over the years since --since, copied from real Powys records
with new references, dates and slightly moved locations. Only for testing: never publish it.
"""
import argparse, datetime as dt, json, random, sqlite3, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from wales import AUTHORITIES

TOTALS = {"Gwynedd": 34356, "Conwy": 30297, "Denbighshire": 29845, "Flintshire": 35917, "Wrexham": 30385,
          "Ceredigion": 29339, "Pembrokeshire": 34068, "Carmarthenshire": 55580, "Swansea": 61336,
          "Neath": 31199, "Bridgend": 33125, "Glamorgan": 42951, "Cardiff": 77467, "Rhondda": 80310,
          "Caerphilly": 30731, "Blaenau Gwent": 4228, "Torfaen": 18279, "Monmouthshire": 33894,
          "Newport": 35843, "Powys": 49068, "Merthyr Tydfil": 11814, "Brecon Beacons": 13904,
          "Pembroke Coast": 17266, "Snowdonia": 14774, "Anglesey": 28735}
FIRST = dt.date(2000, 1, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out"); ap.add_argument("--since", default="2015-01-01"); ap.add_argument("--scale", type=float, default=1.0)
    ap.add_argument("--src", default=str(Path(__file__).resolve().parent.parent / "planning.db"))
    a = ap.parse_args()
    src = sqlite3.connect(a.src); src.row_factory = sqlite3.Row
    rows = [dict(r) for r in src.execute("SELECT * FROM applications")]
    schema = [r[0] for r in src.execute("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'")]
    Path(a.out).unlink(missing_ok=True)
    db = sqlite3.connect(a.out)
    for s in schema:
        db.execute(s)
    since, today = dt.date.fromisoformat(a.since), dt.date(2026, 12, 10)
    frac = (today - since).days / (today - FIRST).days
    rnd = random.Random(1)
    cols = list(rows[0].keys())
    q = f"INSERT INTO applications ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})"
    n = 0
    for auth in AUTHORITIES:
        planit = auth[0]
        count = int(TOTALS[planit] * frac * a.scale)
        dx, dy = rnd.uniform(-1.2, 0.6), rnd.uniform(-0.9, 0.7)
        batch = []
        for i in range(count):
            r = dict(rnd.choice(rows))
            start = since + dt.timedelta(days=int((today - since).days * (i / count) ** 0.9))
            yy = start.year % 100
            uid = f"S/{yy:02d}/{i:06d}/{r['app_type'][:3].upper() if r['app_type'] else 'FUL'}"
            r.update(name=f"{planit}/{uid}", area_name=planit, uid=uid, slug=None, start_date=start.isoformat(),
                     decided_date=(start + dt.timedelta(days=rnd.randint(30, 120))).isoformat() if start < today - dt.timedelta(days=150) else r["decided_date"],
                     app_state=rnd.choice(["Permitted", "Permitted", "Permitted", "Rejected", "Withdrawn", "Conditions"]) if start < today - dt.timedelta(days=150) else r["app_state"],
                     last_different=(start + dt.timedelta(days=rnd.randint(1, 200))).isoformat() + "T00:00:00",
                     lat=(r["lat"] + dy + rnd.uniform(-0.05, 0.05)) if r["lat"] is not None and rnd.random() > 0.04 else None,
                     lng=(r["lng"] + dx + rnd.uniform(-0.05, 0.05)) if r["lng"] is not None else None)
            raw = json.loads(r["raw_json"]); raw.update(name=r["name"], uid=uid, area_name=planit, start_date=r["start_date"])
            r["raw_json"] = json.dumps(raw)
            batch.append([r[c] for c in cols])
        db.executemany(q, batch); n += count
    db.commit()
    db.execute("VACUUM")
    print(f"{n} synthetic records in {a.out}")


if __name__ == "__main__":
    main()
