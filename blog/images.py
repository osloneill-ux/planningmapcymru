"""Pick the dots for each post's map picture. Writes the JSON that blog/images.mjs draws.

  python blog/images.py planning.db /tmp/maps.json && node blog/images.mjs /tmp/maps.json
"""
import json, sqlite3, sys
from pathlib import Path
import stats as st

HERE = Path(__file__).resolve().parent
rows = [r for r in st.load(sqlite3.connect(sys.argv[1])) if r["sd"][:4] == st.YEAR and r["la"] is not None
        and 51.35 < r["la"] < 53.45 and -5.4 < r["lo"] < -2.62]
out = {"base": [[r["lo"], r["la"]] for r in rows], "posts": []}
for p in sorted((HERE / "posts").glob("*.md")):
    meta = dict(x.split(": ", 1) for x in p.read_text(encoding="utf-8").split("---\n")[1].strip().splitlines())
    kind, _, arg = meta["map"].partition(" ")
    if kind == "topic":
        rx = st.rx_for(arg)
    test = {"all": lambda r: True, "topic": lambda r: rx.search(r["d"]), "type": lambda r: r["ty"] == arg,
            "state": lambda r: r["st"] == arg, "area": lambda r: r["a"] == arg, "areas": lambda r: r["a"] in arg.split(","),
            "place": lambda r: True}[kind]
    out["posts"].append({"slug": meta["slug"], "place": [float(x) for x in arg.split(",")] if kind == "place" else None,
                         "zoom": kind == "area", "hits": [i for i, r in enumerate(rows) if test(r)]})
Path(sys.argv[2]).write_text(json.dumps(out))
