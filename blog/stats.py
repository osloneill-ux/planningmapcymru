"""Work out the figures used in the blog posts, from planning.db. Writes blog/stats.json.

Run by hand only when the posts are being revised:  python blog/stats.py path/to/planning.db
The figures are kept in stats.json so a published post does not change under its readers.
Counts are of applications received in 2025. "Approved" includes approved with conditions, and the
approval rate is approved / (approved + refused): undecided and withdrawn ones are left out.
Topics are found by words in the description, so they are a good guide and not an exact count.
"""
import json, re, sqlite3, statistics, sys
from collections import Counter
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import wales  # noqa: E402

YEAR = "2025"
NOT_PAPERWORK = r"^(?!.*(discharge|non.material|condition))"
TOPICS = {
    "ext": r"\bextension", "single": r"single.stor", "two": r"(two|2|double).stor",
    "loft": r"\bloft|dormer", "porch": r"\bporch", "conservatory": r"conservator(y|ies)", "garage": r"\bgarage",
    "annexe": r"\bannexe?\b", "garden": r"garden (room|office|studio)|summer ?house|home office",
    "barn": r"(conver\w*|change of use).{0,60}\b(barn|agricultural building|outbuilding)|\bbarn.{0,40}conver",
    "holiday": r"holiday|glamping|shepherd|camping|\bpods\b|short.term let", "solar": r"solar|photovoltaic|\bpv\b",
    "heatpump": r"heat pump", "windows": r"replac\w*.{0,30}window|window.{0,30}replac",
    "hmo": r"\bhmo\b|multiple occupation",
    "house": r"(erection|construction|proposed|new|1|one|single|detached).{0,40}(dwelling\b(?! ?house extension)|bungalow)",
    "replacement": r"replacement (dwelling|house|bungalow)",
    "retro": r"retrospective|retention of|\bretain", "vary": r"variation of|\bvary|section 73|\bs73",
    "nma": r"non.material", "discharge": r"discharge|details (reserved|pursuant)|approval of details",
    "farm": r"agricultural|livestock|slurry|poultry", "balcony": r"balcon", "access": r"dropped kerb|vehicular (access|crossover)|new access",
    "cou": r"change of use", "shopfront": r"shop ?front", "fence": r"\bfenc|boundary wall",
    "lawful": r"lawful", "render": r"\brender|cladding|external wall insulation", "decking": r"raised (deck|patio|platform)|decking",
}
OK = {"Permitted", "Conditions"}


def summary(rows):
    c = Counter(r["st"] for r in rows)
    days = [r["days"] for r in rows if r["days"] is not None]
    dec = c["Permitted"] + c["Rejected"]
    return {"n": len(rows), "ok": c["Permitted"], "ref": c["Rejected"], "wd": c["Withdrawn"], "und": c["Undecided"],
            "rate": round(100 * c["Permitted"] / dec) if dec else None,
            "refrate": round(100 * c["Rejected"] / dec) if dec else None,
            "days": round(statistics.median(days)) if len(days) >= 20 else None, "ndays": len(days),
            "in8": round(100 * sum(d <= 56 for d in days) / len(days)) if len(days) >= 20 else None}


def rx_for(k):
    v = TOPICS[k]
    return re.compile(v if k in ("vary", "nma", "discharge", "lawful") else NOT_PAPERWORK + ".*(?:" + v + ")", re.S)


def load(db):
    out = []
    for a, ty, st, sd, dd, desc, com, la, lo in db.execute(
            "SELECT area_name,app_type,app_state,start_date,decided_date,description,community,lat,lng FROM applications"):
        if a not in wales.AUTH or not sd:
            continue
        days = None
        if dd:
            days = (date.fromisoformat(dd[:10]) - date.fromisoformat(sd[:10])).days
            days = days if days >= 0 else None
        out.append({"a": wales.AUTH[a]["slug"], "ty": ty or "Other", "st": wales.state_of(st, dd, a), "sd": sd[:10], "days": days,
                    "d": (desc or "").lower(), "t": wales.norm_town(com), "la": la, "lo": lo})
    return out


def main(path):
    allrows = load(sqlite3.connect(path))
    rows = [r for r in allrows if r["sd"][:4] == YEAR]
    RX = {k: rx_for(k) for k in TOPICS}
    s = {"all": summary(rows), "asof": "2026-12-30"}
    s["year"] = dict(sorted(Counter(r["sd"][:4] for r in allrows if "2017" <= r["sd"][:4] <= "2025").items()))
    s["yearx"] = dict(sorted(Counter(r["sd"][:4] for r in allrows if "2017" <= r["sd"][:4] <= "2025" and r["a"] != "rhondda-cynon-taf").items()))
    s["month"] = {m: round(n / 7) for m, n in sorted(Counter(r["sd"][5:7] for r in allrows if "2019" <= r["sd"][:4] <= "2025").items())}
    s["type"] = {t: summary([r for r in rows if r["ty"] == t]) for t in sorted({r["ty"] for r in rows})}
    s["area"] = {}
    for a in wales.AUTH.values():
        mine = [r for r in rows if r["a"] == a["slug"]]
        x = summary(mine); x["name"] = a["en"]
        x["full"] = summary([r for r in mine if r["ty"] == "Full"])
        x["types"] = dict(Counter(r["ty"] for r in mine).most_common())
        x["towns"] = Counter(r["t"] for r in mine if r["t"]).most_common(8)
        x["topics"] = {k: summary([r for r in mine if rx.search(r["d"])]) for k, rx in RX.items()}
        s["area"][a["slug"]] = x
    s["topic"] = {}
    for k, rx in RX.items():
        hit = [r for r in rows if rx.search(r["d"])]
        x = summary(hit)
        x["areas"] = Counter(r["a"] for r in hit).most_common(6)
        x["year"] = dict(sorted(Counter(r["sd"][:4] for r in allrows if "2017" <= r["sd"][:4] <= "2025" and rx.search(r["d"])).items()))
        s["topic"][k] = x
    s["town"] = {t: summary([r for r in rows if r["t"].lower().startswith(t)]) for t in
                 ("machynlleth", "aberystwyth", "llanidloes", "dolgellau", "tywyn", "glantwymyn", "newtown", "cadfarch", "aberdyfi", "borth")}
    (HERE / "stats.json").write_text(json.dumps(s, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return rows, s


if __name__ == "__main__":
    main(sys.argv[1])
