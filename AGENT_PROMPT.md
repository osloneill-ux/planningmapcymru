# Brief: finish and launch the Wales planning tracker

You are picking up a small, partly built project. This brief gives you the purpose, the rules that matter and why, the state of the code, and the work to do. The code in this repository was written without internet access and has only been tested against simulated data, so part of your job is to prove it works for real and fix what does not.

## What we are building and for whom

A free, public, bilingual (Welsh and English) website that shows planning applications across Wales on a map. The audience is local residents and community and town councils, not planning professionals. The site succeeds if a resident can type a postcode, see what has been applied for nearby, understand its status in plain language, see roughly when comments close, and click through to the council's own page to read the documents and comment.

The owner is Oliver, a conservation architect who works on Welsh projects. He is comfortable with technical detail but is not a professional developer, so keep the stack simple and explain your decisions in plain language. A later goal, not part of this brief, is to flag applications that affect listed buildings and conservation areas using Cadw's open data.

## How it works

1. `planit_update.py` runs nightly in GitHub Actions. It asks the PlanIt API (planit.org.uk, a free aggregator of UK council planning registers) for Welsh applications whose source record changed in the last two days, and upserts them into a SQLite file, `planning.db`, logging each run in a `runs` table.
2. `export_geojson.py` writes the last 365 days from the database to `site/applications.geojson` and `site/data.js` (the same data as `const DATA = ...;`).
3. The workflow commits the database and the two data files back to the repository.
4. Cloudflare Pages is connected to the repository with no build command and `site` as the output directory, so each nightly commit republishes the map.
5. `site/index.html` is a single page using MapLibre GL JS with the OpenFreeMap "positron" style. It loads `data.js`, clusters the points, colours them by status, and offers text search, postcode search through Postcodes.io, status filters, an "open for comment" filter and a Cymraeg/English toggle.

`site/data.js` currently holds 60 invented records marked `"sample": true`, which makes the page show a warning banner. The first real export replaces it and the banner disappears.

## Rules that are not negotiable, and why

The project depends on the goodwill of PlanIt, which one person runs for free, and of the councils whose registers it reads. Losing that goodwill ends the project, so these rules outrank speed and completeness.

- Be a polite PlanIt client. Its owner asks for automated requests only between 18:00 and 06:00 UK time, about 60 seconds between requests, about 300 requests a day at most, and a User-Agent containing a contact email. The script enforces the delay and a 250-request cap; do not loosen them. This applies to your own testing too: make live requests only inside that window, and keep a test to a handful of requests.
- Treat a refusal as a refusal. PlanIt's 403s are temporary, so the script waits and tries twice more. On a CAPTCHA, or repeated 403s or 429s, stop and tell Oliver. Never rotate IP addresses, use proxies, spoof a browser or change the User-Agent to get around a block. In the UK, deliberately bypassing a block risks being unauthorised access, and it would also wreck the relationships the site relies on.
- Do not scrape council websites directly. That needs each council's permission, which Oliver will seek himself. PlanIt is the only data source in this brief.
- Store no personal names. PlanIt already omits applicant, agent and case officer names; do not add them from anywhere else.
- Link to documents, never copy them. Plans and drawings are copyright, and redaction is the council's responsibility. Each record carries `council_url`; that is where users go to read documents and to comment. The site must not collect comments itself.
- Comment deadlines are indicative. Where PlanIt has no consultation end date, the export estimates 21 days from the start date and sets `close_estimated`. Councils differ on late comments, so the page must keep saying the date is an estimate and to check with the council.
- Do not send email or contact PlanIt or any council on Oliver's behalf. Draft the message and hand it to him.

## What is and is not verified

Verified offline, against a simulated PlanIt and a hand-made database: paging, the 429 wait and retry, stopping on a 403, upserting without duplicates, the run log, and the export's field mapping. The workflow file parses as YAML.

Not verified, and yours to check:

- No live PlanIt request has ever been made. The area names "Wales", "Ceredigion", "Gwynedd" and "Powys" are assumptions; confirm them with `/api/areas/json?region=Wales&pg_sz=60&select=area_name,total,min_date,max_date,valid_locations,postcode_locations`. Remember that Eryri, Bannau Brycheiniog and Pembrokeshire Coast national parks are separate planning authorities.
- The `select` aliases (`community:other_fields->parish`) follow PlanIt's documented syntax but are untried. If PlanIt returns a 400, set `USE_SELECT = False` and check that full records stay under its 1,000 kB response cap at the current page size.
- Whether PlanIt accepts requests from GitHub's shared runner addresses is unknown.
- The web page has never been opened in a browser. In particular, the cluster count labels assume the base map provides a font called "Noto Sans Regular"; if the numbers are missing, read the style's glyph settings and use a font it does provide.
- Whether the workflow's automated commit triggers a Cloudflare Pages deployment has not been confirmed.
- The Welsh interface text was machine-written. Leave it in place but list every string for review by a fluent speaker; do not present it as checked.

## The work, in order

1. Ask Oliver for the three things only he can supply: a project contact email for the User-Agent (the script refuses to run until `CHANGE-ME` is replaced), the repository name and whether it is public or private, and whether he has a domain. Wait for the email before any live request.
2. Open `site/index.html` locally with the sample data and fix anything broken. Check it at phone width, by keyboard alone, and in both languages.
3. Inside PlanIt's time window, run `python planit_update.py --auth Ceredigion --days 30` (using the confirmed area name). Fix what fails, then run the export and confirm real records appear on the map with working council links.
4. Report the Welsh data picture to Oliver from the areas query: record counts, date range and share of records with a location for each authority, and which authorities PlanIt marks as stale. He needs this to decide whether PlanIt is good enough for launch.
5. Put the code on GitHub, run the workflow once by hand with `--auth Ceredigion --days 30`, and confirm the database and data files are committed.
6. Set up Cloudflare Pages as described above, and confirm the next scheduled run produces a new deployment.
7. Only then widen to all of Wales, and backfill at most the last 12 months, one authority at a time using `--start` and `--end`, staying inside the nightly cap. Tell Oliver before any larger backfill, because that needs the PlanIt owner's agreement.

## Known gaps you may improve once the above works

- Records without coordinates (about 9% UK-wide in PlanIt) are counted but not listed anywhere. A simple list view for them would help.
- About a quarter of PlanIt locations come from the postcode, so pins can be off the property. A short note on the page would be honest.
- The page should show when an authority's data is stale; at present it shows only one overall "last updated" time.
- A filter by community council area would serve clerks well; the `town` property carries the community name where PlanIt has it.
- `planning.db` is committed nightly, which bloats the repository history, and GitHub rejects files over 100 MB. Fine for a pilot; propose an alternative before launch.
- Attribution for the base map and data sources should be visible and complete.

Keep changes small and in the existing style: plain Python with `requests` and `sqlite3`, one HTML file with no build step. Do not add frameworks, a server or a hosted database without asking; Oliver has to be able to maintain this.

## What to report back

When you stop, write Oliver a short plain-prose summary: what now works and how you checked it, what you changed and why, what is still unverified, and any decisions waiting on him. Say clearly if a check could not be run. If something in this brief turns out to be wrong, say so; the brief was written before any of it met the real world.
