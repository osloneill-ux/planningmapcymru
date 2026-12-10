# Planning Map Cymru (Map Cynllunio Cymru)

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

## Letter writer and Google sign-in

`site/comment.html` drafts a comment letter with Workers AI (`worker/index.js`). People must
sign in with Google first (`worker/auth.js`). Kept in the `planningmapcymru-usage` KV store:
one record per person (Google account ID, email, first/last use, letters drafted; deleted 12
months after last use) and daily counts. Limits: `DAILY_CAP` letters a day in total,
`USER_DAILY_CAP` per person, 3 a minute per internet address. See `site/privacy.html`.

Setup (once):
1. Google Cloud console: create a project, set up the OAuth consent screen (External, scopes
   `openid` and `email`), then create an OAuth client ID of type "Web application" with the
   authorised redirect URI `https://<site address>/auth/google/callback`.
2. Cloudflare dashboard > Workers & Pages > planningmapcymru > Settings > Variables and
   Secrets: add three secrets, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `SESSION_SECRET`
   (a long random string, e.g. from a password manager). Use type "Secret" so deploys keep them.
