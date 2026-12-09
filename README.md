# Wales planning tracker

A free, bilingual map of planning applications in Wales for local communities. Data comes from the PlanIt API (planit.org.uk); each record links back to the council's own register.

Status: prototype. Tested only against simulated data. `site/data.js` contains invented sample records until the first real export.

## Quick start

    python -m venv .venv && .venv/bin/pip install -r requirements.txt
    export PLANIT_CONTACT="your project email"     # sent to PlanIt in the User-Agent; not stored in the code
    .venv/bin/python planit_update.py --areas                         # Welsh area report (2 requests), 18:00-06:00 UK time only
    .venv/bin/python planit_update.py --auth Ceredigion --days 30     # 18:00-06:00 UK time only
    cd site && ../.venv/bin/python ../export_geojson.py --db ../planning.db
    # open site/index.html in a browser

## Files

- `planit_update.py` – nightly collector (SQLite, polite rate limits, run log)
- `export_geojson.py` – writes `applications.geojson` and `data.js` for the map
- `site/index.html` – MapLibre map with postcode search, filters, Welsh/English toggle
- `.github/workflows/planit.yml` – nightly GitHub Actions job
- `AGENT_PROMPT.md` – brief for a coding agent taking the project forward

In GitHub, set the same email as a repository variable named `PLANIT_CONTACT`
(Settings > Secrets and variables > Actions > Variables). The nightly job starts at 19:07 UTC.

## Hosting

A Cloudflare Worker named `planningmapcymru`, connected to this repository (Workers Builds, deploy command `npx wrangler deploy`). `wrangler.jsonc` publishes only the `site` folder as static files. Every push to `main`, including the nightly data commit, redeploys the site.

## Ground rules

Stay within PlanIt's usage guidelines, never work around a block, store no personal names, link to council documents and do not copy them. See `AGENT_PROMPT.md` for the reasons.
