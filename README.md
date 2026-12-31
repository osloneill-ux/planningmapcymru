# Planning Map Cymru (Map Cynllunio Cymru)

A free, bilingual map of planning applications across Wales.

**Use it at [map.planninghelp.cymru](https://map.planninghelp.cymru)**

Type a postcode or a place name to see what has been applied for nearby. Each application shows its status in plain language, roughly when comments close, and a link to the council's own page, where you can read the documents and comment.

It is built for residents and for community and town councils, not just planning professionals. Every page works in Welsh and English.

## What you can do

- Search by postcode, town, village or application reference.
- Filter by status, type of application and council, or show only those open for comment.
- Open any application for its details and a link to the council's register.
- Browse a page for each council and each town or community.
- Draft a comment letter with the free letter writer, then send it to the council yourself.
- Sign in to save applications and keep a list of the ones you care about.

## Where the data comes from

Applications come from [PlanIt](https://www.planit.org.uk), a free service that collects UK council planning registers. The map is updated every night for all 25 Welsh planning authorities, including the three national parks.

When PlanIt has stopped receiving new records from a council, recent applications are copied by hand from that council's own register. Those records are clearly marked.

Please bear in mind:

- Closing dates are estimates, usually 21 days from the start date. Always check with the council.
- Some pins are placed by postcode, so they can sit a little away from the property.
- The council's register is always the official record.

## Our ground rules

- No personal names. Applicants, agents and case officers are never shown.
- Link to documents, never copy them. Plans and drawings stay on the council's site.
- The map does not collect comments. You comment directly with the council.
- Be a polite PlanIt user. Requests run only overnight, slowly and within PlanIt's usage guidelines.

## Privacy

The map needs no account to use. Signing in is only needed for the letter writer and saved applications. See the [privacy notice](https://map.planninghelp.cymru/privacy) for what is kept and for how long.

## Run it yourself

You need Python 3.12 and Node.js.

    python -m venv .venv && .venv/bin/pip install -r requirements.txt
    export PLANIT_CONTACT="your email"        # sent to PlanIt so they can contact you; not stored in the code
    .venv/bin/python planit_update.py --nightly --backfill off   # only between 18:00 and 06:00 UK time
    cd site && ../.venv/bin/python ../export_geojson.py --db ../planning.db && cd ..
    .venv/bin/python build_pages.py
    node dev/serve.mjs 8788                   # then open http://localhost:8788

To try the site without calling PlanIt, `dev/make_synthetic.py` makes a pretend database.

Tests:

    node --test tests/*.test.mjs
    node --experimental-detect-module --test test/
    python3 -m unittest discover tests
    python3 -m unittest discover test

## How it is built

- `planit_update.py` collects applications each night into a SQLite database, with polite rate limits.
- `import_council_records.py` adds records copied from council registers (`data/council_records/`).
- `export_geojson.py` writes the map data (`site/applications.geojson`).
- `build_pages.py` writes the council and town pages and the sitemap.
- `wales.py` lists the 25 Welsh planning authorities and their Welsh and English names.
- `site/` is the website: a [MapLibre](https://maplibre.org) map on [OpenFreeMap](https://openfreemap.org) tiles, with no build step.
- `worker/` is a [Cloudflare Worker](https://developers.cloudflare.com/workers/) that serves application pages, sign-in and the letter writer.
- `constraints_build/` prepares the map's planning-constraints layer.
- `.github/workflows/planit.yml` runs the nightly update in GitHub Actions.
- `blog/` holds the blog posts. `build_blog.py` builds them and `.github/workflows/blog.yml` publishes them.

Hosting, sign-in, payments, email updates and the blog are explained in [SETUP.md](SETUP.md).

## Credits

- Planning data from [PlanIt](https://www.planit.org.uk) and the councils' own registers.
- Base map from [OpenFreeMap](https://openfreemap.org), with data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- Postcode search by [Postcodes.io](https://postcodes.io); place search by [Nominatim](https://nominatim.org).
- Boundaries contain Ordnance Survey and ONS data, under the Open Government Licence.

## Help improve it

Spotted a mistake or have an idea? [Open an issue](https://github.com/osloneill-ux/planningmapcymru/issues). Welsh corrections from fluent speakers are especially welcome.

Planning Map Cymru is run by [Planning Help](https://planninghelp.cymru).
