# Handoff: state of the project (9 December 2026)

Read `AGENT_PROMPT.md` first: its rules on PlanIt, councils, personal data and documents still apply.

## Live
- Site: https://map.planninghelp.cymru/ (custom domain set in `wrangler.jsonc`; the old
  https://planningmapcymru.osl-oneill-492.workers.dev/ still works. Cloudflare Worker `planningmapcymru`,
  deployed by Workers Builds on every push to `main`; `wrangler.jsonc` publishes `site/` and runs
  `worker/` for `/api/*`, `/auth/*`, `/sitemaps/*` and `/<council>/applications/*`).
- Data: nightly GitHub Action at 19:07 UTC for all 25 Welsh planning authorities, then a
  backfill of older applications (see "All of Wales" below). Contact email comes from the
  `PLANIT_CONTACT` repo variable or secret. `planning.db` lives on the `data` release, not in git.

## Pages (one shared design system: `site/style.css`)
- `index.html` map; `comment.html` letter writer; `guide.html` how to comment; `privacy.html`.
- Design idea: the yellow planning site notice is the one bold element (`.notice-card`); slate
  ink, cool paper, Atkinson Hyperlegible Next (has Welsh ŵ/ŷ). Keep it to one button pair, one
  radius scale, visible focus, 44px targets, both languages for every string.
- `icon.svg` is the favicon (the notice on its post); `share.jpg` (1200x630 screenshot of the map)
  is the link-preview picture, referenced by absolute URL from `index.html`.

## Search and SEO (10 December 2026, branch `seo/map-pages`)
- `build_pages.py` (plain Python, no libraries) reads `site/applications.geojson` and writes
  `site/councils.html`, `site/powys.html`, `site/powys/<town>.html` for every town or community with
  5 or more applications, the same under `site/cy/` in Welsh, and `site/sitemap.xml`. It runs nightly
  after the export; the workflow commits `site/` with `git add -A`, so pages for towns that drop
  below 5 are removed. Generated files carry `<meta name="generator" content="build_pages.py">`;
  never edit them by hand. Ceredigion has no applications, so its page is `noindex` and not in the sitemap.
- Hand-written pages (map, guide, privacy, comment) keep `?lang=cy` as their Welsh address. A small
  script in each `<head>` sets `lang`, the Welsh title and description and the canonical link; the
  hreflang links and JSON-LD are static. Links between pages now use clean URLs (`/guide`).
- Map: `?app=<PlanIt name or id>` opens that application at zoom 14 and skips the splash;
  `?council=Powys` picks the council filter. A short about text and links to the council pages sit in
  the data notes under "Updated" (static HTML, so crawlable), plus a `<noscript>` note.
- `site/robots.txt` allows everything and points to the sitemap. Cloudflare prepends its managed
  content-signals comments when that setting is on.
- Per-application pages were left out on purpose (see the pull request for how to add them).

## Name and first view (10 December 2026, same branch)

- The site is now called "Planning Map Cymru" (Welsh "Map Cynllunio Cymru"), matching how Olly's other sites link to it. It replaces "Wales planning tracker" / "Traciwr cynllunio Cymru" in the header, splash, `<title>` (now also set per language), og/meta, and the headers and titles of comment, guide and privacy pages. `share.jpg` was retaken. There is no web manifest. Code comments and AGENT_PROMPT.md still use the old name.
- The first view no longer fits all of Wales (that left Wales small with lots of sea and England). `HOME` in index.html is the 1st to 99th percentile box of the pins inside the pilot area (Powys and Ceredigion), with a minimum size, falling back to the whole pilot box when there is no data. `homePad()` leaves room for the map tools, the key, pin size and, on phones, the bottom sheet.
- Until someone moves the map (drag, zoom, search, choosing a pin), it refits after the sidebar folds or unfolds, on window resize and when the phone sheet changes size (`homeView` flag; `map.resize` is wrapped so its own move events do not count as the user moving the map).

## Splash, how-to and layout pass (10 December 2026, branch `design/splash-and-layout`)
All in `site/index.html` unless noted. Checked with Playwright at 1366x768, 1440x900, 1920x1080,
768x1024 and 375x812, both languages, keyboard, reduced motion; no console errors.
- Header: one row across the full width (list toggle, logo and name, Help, How to comment, language).
  The name no longer wraps at desktop widths.
- Splash (`#splash`): Wales outline draws in, about 14 real applications drop onto it as pins, the
  yellow notice unfolds and the title reveals; about 3 s, then it fades. "Open the map", Escape or a
  click skips it; "How to use the map" opens the how-to. Once per browser tab session
  (`sessionStorage` key `pmc-splash`); `?intro=1` or "Play the intro again" in Help shows it again;
  `?intro=0` never. Off under reduced motion. The map loads behind it. The outline is simplified
  from ONS local authority boundaries (martinjc/UK-GeoJSON; OGL, contains OS data).
- How to use the map (`<dialog id="help">`): six steps, Back/Next, arrow keys, Escape, focus returns
  to the button that opened it. Step 6 links to `guide.html`.
- Sidebar folds away on wide screens (header button, `aria-expanded`, state in `localStorage`
  `pmc-side`, `inert` while folded, `map.resize()` when the slide ends).
- Filters fold up under the search box (button beside it, `localStorage` `pmc-find`; shut by default
  on phones). When shut, a yellow badge counts filters that are not on their default.
- Up to 900px wide the list is a bottom sheet over a full-screen map: peek (search and count),
  half and full; drag the bar, or press it (Arrow Up/Down too). Opening a card drops it to peek;
  a search goes to half; focusing the search box goes to full. No more page scroll under the map.
- Key (legend) is a fold-out strip; open by default on screens 900px tall or more. Data notes fold
  under "Updated <date>" at the foot of the list; open by default on screens 1000px tall or more.
- Sidebar 360px (to 1279px), 380px, 420px (from 1600px). List rows a little tighter.
- Logo and title font: new mark (the notice on a post whose foot is a map pin, on a Planning Help
  green tile) in `icon.svg` and every page header. Site name in Figtree 800, self-hosted in
  `site/fonts/` with its OFL licence; Lexend and Barlow Condensed are there too as the other two
  options (see the comment at the top of `style.css` to switch). Body text is still Atkinson.
- New Welsh strings for review: Cuddio'r rhestr, Dangos y rhestr, Cuddio'r hidlwyr, Dangos yr
  hidlwyr, "N hidlydd ymlaen", Cymorth, Allwedd, Diweddarwyd, Dangos mwy/llai o'r rhestr, Map am
  ddim o geisiadau cynllunio, the splash line, Agor y map, Sut i ddefnyddio'r map, Cam N o 6,
  Yn ôl, Nesaf, Gorffen, Chwarae'r cyflwyniad eto, and the six how-to steps.

## Map redesign (10 December 2026)
Oliver asked for a more contemporary map; the map page now departs from the light paper look
(guide, letter and privacy pages keep it). All of it lives in `site/index.html`.
- Dark: OpenFreeMap "dark" basemap, dark sidebar, pill search and selects (Show me / Sort by /
  Council). The yellow site notice stays the one bright element: accent, selected row, the card.
- Rows and pins carry a line icon for the PlanIt `type` (Full, Outline, Conditions, Heritage,
  Amendment, Trees, Advertising, Telecoms, Other), ringed in the status colour, plus a
  "N days left" badge when open for comment. Sort by newest, closing soonest or nearest (after a
  postcode or "locate me").
- Groups (clusters) are HTML markers drawn as soft blobs: one SVG lobe per decision, sized by its
  share (`clusterProperties` counts per status), merged by an SVG "goo" filter (`#goo`) and
  drifting slowly. The count sits in the middle, the open-for-comment count beneath. The arcs that
  joined groups were removed on 10 December at Oliver's request; the leader line to the card stays.
- Filters: Show me (status or open), Type (PlanIt type, with counts), Sort by, Council.
- Search: a postcode (Postcodes.io) flies there, sorts by distance and draws a dashed 1 km ring.
  Any other word filters the list as you type; on Enter, if nothing matches a number-like
  reference, it asks Nominatim (OpenStreetMap) for the place, once per Enter, never while typing,
  as its usage policy requires. A town's community boundary is preferred over its point; a
  village with no boundary gets a 1.5 km circle. The area is outlined in yellow (drawn in), the
  rest of the map dims, and the list narrows to applications inside it ("N in Rhayader").
  Brecon shows 0: the Brecon-addressed applications are in outlying villages.
- Map tools (top left): "Place names" makes town and village names white and bigger and fades
  and blurs the applications, so you can find where you are; a pause button stops the blob drift.
- No automatic zoom. Clicking a group lists its applications ("Zoom in" is a button); clicking an
  application brings up the yellow card with a rise-and-stagger animation and a glowing leader
  line to the pin; the map only pans if the pin would be hidden. Postcode search still flies to
  zoom 13 because that is the point of a postcode search.
- Animations: page entrance once on load; markers pop in and shrink out as groups split and
  merge; blobs drift (the only loop: pause button, off under reduced motion); a ripple on the
  clicked group; the chosen pin bounces; the count rolls to its new number; the list settles in
  when its contents change; the searched area draws in; card in/out with its leader line. All
  off under reduced motion.
- Gotchas: never animate `transform` on a MapLibre marker element (it positions markers with
  transform; animate its children); markers are re-read from the source on `idle` as well as
  `moveend`, because the last `sourcedata` event can arrive before the source reports loaded.
- `privacy.html` now says postcode and place searches go to Postcodes.io and Nominatim.
- `share.jpg` retaken from the dark design.

## Frontend pass (9 December 2026, commit 6ff9c78)
Checked by hand in a browser at desktop and phone width, in both languages and by keyboard.
- Map card (popup): the pin now sits low in the map with the card above it, so the whole card
  and its buttons show; one card open at a time; the card scrolls if the map is short. The
  "Open for comment" tag turns dark on the yellow card. Close button 44px, clear of the pin-hole.
- The open application gets a slate ring on the map (`sel` layer) and a highlighted list row
  (`aria-current`). Escape closes the card and returns focus to the list row.
- Phones: header stays one row (title on two lines, "How to comment" shortens to Guide/Canllaw);
  map is 60% of the screen and frames all of Wales (`bounds`, not a fixed zoom); tapping a list
  row scrolls the map into view; credits start folded; MapLibre buttons 44px.
- Filter chips 44px. A search with no matches shows a message and a "Clear search and filters"
  button. The data notes under the list are separate lines.
- Focus ring on list rows is slate (the yellow ring was too faint on white).
- Welsh dates use hand-written month names (browsers have none for `cy`), on the map and the
  letter page. The letter page now formats its dates instead of showing 2026-12-21.
- Bug fixed: `comment.html` defined the `council` string twice in each language, so the
  "Council" row read "Open the council's page to send it". The button label is now `send`.
- Every page has a description, Open Graph tags and the favicon.

Design checks: the taste skill's copy checker passes on all pages. Its layout checker crashes on
these pages and its consistency checker mostly flags marketing-page rules (hero, one section per
screen, no street addresses) that don't fit a map tool. Node 22 for those scripts is in
`~/.local/node/bin` on Oliver's Mac (not on the shell PATH).

## Letter writer
- Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), Google sign-in required, 5 letters per
  person per day, 60 per day in total, 3 a minute per IP. KV namespace `planningmapcymru-usage`.
- Waiting on Oliver: Google OAuth client and three Worker secrets (`GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`); SETUP.md "Letter writer" has the steps.
- Email sign-in (Resend) deferred until there is a sending domain.

## Findings
- PlanIt marks Ceredigion, Gwynedd, Denbighshire and Blaenau Gwent as stale (no new records since
  June/July 2026). A note to PlanIt's owner was drafted for Oliver to send.
- PlanIt omits `total` when nothing matches; the collector treats that as zero results.
- Powys council links open the right application page; consultation end dates are mostly missing,
  so closing dates are the 21-day estimate (labelled as such).

## Not yet done
- Widen nightly run to all Welsh authorities and backfill 12 months, one authority at a time,
  after PlanIt's owner replies.
- Fluent-speaker review of all Welsh text, including the guide and AI Welsh letters. New since
  6ff9c78: "Canllaw", "Dim ceisiadau'n cyfateb i'r chwilio a'r hidlwyr hyn.", "Clirio'r chwilio
  a'r hidlwyr", and the month names (Ion, Chwef, Maw... and Ionawr, Chwefror... in letters).
- New Welsh strings from the map redesign: Dangos, Trefnu yn ôl, Pob cyngor, Mwyaf diweddar,
  Cau gyntaf, Agosaf, the type names (Llawn, Amlinellol, Amodau, Treftadaeth, Diwygiad, Coed,
  Hysbyseb, Telathrebu), "N diwrnod ar ôl", "yn y grŵp hwn", Chwyddo i mewn, Dangos y cyfan,
  Math, Pob math, Enwau lleoedd, Oedi'r symud, Chwarae'r symud, Agosaf at, Clirio, Heb ganfod y
  lle, Chwilio am, the new search hint, the legend note, and the new privacy sentence.
- `share.jpg` is a one-off screenshot; retake it if the design changes.
- This Mac has no git (Xcode command line tools not installed); the 6ff9c78 changes were
  uploaded through GitHub's web upload page.
- List view for records without a location; per-authority staleness on the map.

## Objection button (10 December 2026)

- Each undecided application's card can show a button, "Write an objection letter" (Welsh
  "Ysgrifennu llythyr gwrthwynebu"), with a one-line note under it. It links to
  `https://objection.planninghelp.cymru/` with the application's `ref`, `council`, `address`,
  `desc`, `url`, `close` and `est` in the address. That page and its form live in the private
  `planning-help-engine` repository, not here.
- The button is hidden until the engine reports the letter is on sale
  (`https://app.planninghelp.cymru/api/products`, product `objection`, `payReady: true`). Add
  `?objection=1` to the map address to see it early. If that request fails the button stays hidden.
- It is a paid service and the letter is English only; the note under the button says so. The free
  "Write a comment" button was taken off the card on 10 December; its page, `/comment`, still works.
- New Welsh strings for review: "Gwasanaeth llythyr â thâl gan
  Planning Help, yn Saesneg. Chi sy'n anfon y llythyr."

## Sign-in and saved applications (10 December 2026, branch `feature/saved-applications`)

- Header "Account" button. Sign in with Google or a 6-digit email code (Resend). Same cookie as the
  letter writer, and the same email address is one account (`user:a<sha256 of email>`; old
  `user:<Google id>` records move across on next sign-in).
- Bookmark Save on each card and list row; "Saved" toggle with a count in the list header, which
  also works in the phone bottom sheet. Signed-out Save opens sign-in and the save completes after.
  `?saved=1` opens the Saved view.
- Account panel: email, saved count, email-updates box, Sign out, "Delete my account and saved
  list" (removes the KV record and codes).
- Email updates: `scheduled()` in `worker/index.js` calls `runAlerts`; off while `ALERTS` is
  `"false"` and the cron line in `wrangler.jsonc` is commented out.
- Needs `RESEND_API_KEY` as a Worker secret; without it only Google sign-in shows.
- New Welsh strings for review (all in `site/account.js`, `S.cy`, and the emails in
  `worker/account.js`): Mewngofnodi; Eich cyfrif; Cyfrif; Cadw; Wedi'i gadw; Wedi'u cadw;
  "N cais wedi'u cadw"; Pob cais; Parhau gyda Google; neu; Cyfeiriad e-bost; Anfon cod ataf drwy
  e-bost; Edrychwch ar eich e-bost; Cod mewngofnodi; Defnyddio cyfeiriad e-bost arall; Anfon cod
  newydd; Wedi mewngofnodi fel; Dangos ceisiadau wedi'u cadw; Anfon diweddariadau ataf drwy e-bost;
  Allgofnodi; Dileu fy nghyfrif a'm rhestr; Ie, dilëwch ef; Canslo; Cau; Nid yw ar y map mwyach;
  Tynnu; "Wedi newid ers i chi ei gadw (roedd yn …)"; Dad-danysgrifio; plus the dialog, error and
  email sentences in those files.

## All of Wales, backfill and application pages (10 December 2026, branch `feature/wales-backfill-and-app-pages`)

- `wales.py`: the 25 Welsh planning authorities (PlanIt name, address slug, English and Welsh
  names, official council names), slugs, dates, the 21-day closing-date estimate. Every closing
  date is flagged as estimated, including consultation end dates.
- `planit_update.py --nightly` (what the workflow runs): (1) update: `different=3` for the PlanIt
  region `Wales` (falls back to the 25 authorities one by one if PlanIt refuses the region),
  always first, with the whole budget available; (2) area check, 2 requests, saved in the `areas`
  table with PlanIt's "stale" flag; (3) a slow backfill: at most `BACKFILL_PER_NIGHT` requests (default 40, about 20,000
  records), never past the 10 spare: whole
  calendar months for all of Wales together, newest first, back to `BACKFILL_FROM` (default
  2015-01-01). The cursor is the one row in the `backfill` table (`done_to` = oldest date fully
  done, plus the month and page in progress). Stops 30 minutes before 06:00 UK, at 250 requests,
  at `--max-minutes`, on a CAPTCHA, repeated 429, or a 403 that two more tries do not clear. Tests: `test/test_planit_update.py`
  (pretend PlanIt and clock; no requests).
- Repository variables: `BACKFILL` (`on`/`off`, default on), `BACKFILL_FROM` and
  `BACKFILL_PER_NIGHT` (default 40; about 2 nights for the last 12 months, 24 back to 2015). The manual run
  also has a backfill on/off choice.
- `planning.db` is on the `data` release as `planning.db.gz`, downloaded and uploaded each night
  (the first run takes the last copy from git history). The job stops rather than start from an
  empty database.
- `export_geojson.py` writes the map's light file: last 12 months, plus still-undecided ones from
  the year before, description cut to 300 characters, with `s` (page slug) and `areas` (stale
  councils and their last date, shown in the data notes and the council filter).
- `build_pages.py` reads `planning.db` and writes the council and town pages for all 25
  authorities, `site/data/` for the Worker (`apps/<council>/<YYYY-MM>.json`, per quarter before
  2015; `idx/` page address to file; `years/`; `meta/`; `tpl.json` with header, footer and every
  word), and the sitemap (one file up to 40,000 addresses, then an index: `sitemaps/pages.xml`
  plus `/sitemaps/<council>-<year>.xml` drawn by the Worker).
- `worker/pages.js`: `/<council>/applications/<slug>` and `/cy/...` (one page per application),
  `/<council>/applications/<year>[/<town>]?page=N` (100 a page), `/api/app?page=|name=` (the map
  uses it to open an older application from `?app=`), and the per-year sitemaps. Pages are cached
  for an hour. Tests: `test/pages.test.js`.
- Local testing: `node dev/serve.mjs 8788` runs the Worker with `site/`; `dev/make_synthetic.py`
  makes a Wales-sized pretend database for measuring sizes.
- New Welsh strings for review: in `T` in `build_pages.py` (application page, year lists,
  "Tudalen y cais hwn", "Darllen y dogfennau a rhoi sylw ar wefan y cyngor", "data hyd at" and
  the stale-council note), the Welsh council names and "ym Mhowys"-style phrases in `wales.py`,
  the page description sentence in `worker/pages.js`, and in `index.html` "Tudalen y cais hwn",
  "data hyd at" and the new about sentence.

## Council register records (10 December 2026, same branch)

PlanIt has had no new applications since June or July 2026 from Ceredigion, Gwynedd, Denbighshire
and Blaenau Gwent (PlanIt marks them "stale"). Recent applications for some of them were copied by
hand from the council's own register (no personal names) into `data/council_records/`.

- `import_council_records.py` runs every night after `planit_update.py` and before the export. It
  adds each record to `planning.db` like a PlanIt record, marked `"source": "council-register"`.
  PlanIt always wins: a record PlanIt already has is never changed, and when PlanIt later sends an
  application we copied, PlanIt's copy replaces ours (its page address stays the same).
- Where a council is stale but has register records newer than PlanIt's last date, the council
  page, its application pages and the map's data notes say the newest applications were copied
  from the council's register on the collection date, and give the latest date. Each such
  application page also says "Source: council register (copied on ...)".

To add a new file of council records:
1. Name it `data/council_records/council_records_YYYY-MM-DD.json` (the date you collected it). It
   is a JSON list; each item has at least `name` ("<PlanIt area name>/<reference>", e.g.
   "Gwynedd/C26/0123/16/LL"), `area_name` (the PlanIt name, e.g. "Gwynedd", "Blaenau Gwent"),
   `uid`, `reference`, `address`, `postcode`, `description`, `app_type` and `app_state` in PlanIt's
   words (Full, Outline, ...; Undecided, Permitted, ...), `start_date`, `decided_date`, `lat`,
   `lng`, `council_url` (the application's page on the council's site), `"source":
   "council-register"` and `collected` (YYYY-MM-DD). No personal names: no applicant or agent.
2. A newer file can repeat records from an older one; the newest file (by name) wins. Old files can
   stay, or be deleted once PlanIt has those applications.
3. Check it locally: `python import_council_records.py && python build_pages.py`, or just commit it;
   the next nightly run adds it. Tests: `test/test_import_council_records.py`.

## Supporters (19 December 2026, branch `feature/supporters`)
- Oliver asked for a thank-you after 15 applications and a paywall after 30, on the link to the
  council's site only. The map stays free. £6 a month or £50 for 12 months. SETUP.md "Supporters" has the setup.
- The council link carries `data-council-link` in three places: the map card, the application pages
  (`worker/pages.js`) and the council and town pages (`build_pages.py`, so they change at the next nightly run).
- The count is per browser and never resets. The wall is a nudge: the data is public.
- If supporter status can't be checked, the link works. Never change that to block people.
- Links on applications open for comment are included in the wall. To leave those free, change
  `councilClick` in `site/support.js`.
- KV `supporter:<id>`: Stripe customer, subscription and payment numbers, and paid-until dates.
- New Welsh for a fluent speaker to check: the `cy` strings in `site/support.js`; `whySupport`, `supporter`,
  `manage`, `delSupport` and `support_failed` in `site/account.js`; "Cefnogi'r map" in `site/privacy.html`.

## Design and accuracy fixes (24 December 2026, branch `fix/antislop-audit-001`)
- "Open for comment" is checked against today's date in the browser, on the map (`ended` in `site/index.html`)
  and on council and town pages (`site/closed.js`), so a missed nightly run no longer shows closed ones as open.
- Council, town and councils pages, and `site/data/tpl.json`, change at the next nightly run, not on merge.
- The Constraints view asks DataMapWales whether the pin is inside a Welsh council's area
  (`geonode:localauthorities_hwm`). Outside it there is no count and no paid report. If that check fails, it
  carries on as if the spot is in Wales.
- Opening the Constraints view used to delete the "Browse by council" link, and every later redraw then failed
  (postcode search, language switch, filters). `introAll` in `site/index.html` keeps the link.
- MapLibre 4.7.1 is served from `site/vendor/` (unchanged from npm). To upgrade, add the new files and change
  the two paths in `site/index.html`.
- `site/404.html` is the page for unknown addresses (`not_found_handling` in `wrangler.jsonc`).
- New Welsh for a fluent speaker to check: `out` in `site/constraints.js`; `objectLate` in `site/index.html`
  (`objlate` in `build_pages.py`); `loading`, `loadfail`, `openmap` and `notfound` in `site/comment.html`;
  the Welsh half of `site/404.html`.
