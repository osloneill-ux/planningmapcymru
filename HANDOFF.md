# Handoff: state of the project (9 December 2026)

Read `AGENT_PROMPT.md` first: its rules on PlanIt, councils, personal data and documents still apply.

## Live
- Site: https://planningmapcymru.osl-oneill-492.workers.dev/ (Cloudflare Worker `planningmapcymru`,
  deployed by Workers Builds on every push to `main`; `wrangler.jsonc` publishes `site/` and runs
  `worker/` for `/api/*` and `/auth/*`).
- Data: nightly GitHub Action at 19:07 UTC, pilot authorities Powys and Ceredigion
  (`--auth Powys,Ceredigion`). Contact email comes from the `PLANIT_CONTACT` repo secret.

## Pages (one shared design system: `site/style.css`)
- `index.html` map; `comment.html` letter writer; `guide.html` how to comment; `privacy.html`.
- Design idea: the yellow planning site notice is the one bold element (`.notice-card`); slate
  ink, cool paper, Atkinson Hyperlegible Next (has Welsh ŵ/ŷ). Keep it to one button pair, one
  radius scale, visible focus, 44px targets, both languages for every string.

## Letter writer
- Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), Google sign-in required, 5 letters per
  person per day, 60 per day in total, 3 a minute per IP. KV namespace `planningmapcymru-usage`.
- Waiting on Oliver: Google OAuth client and three Worker secrets (`GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`); README "Letter writer" has the steps.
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
- Fluent-speaker review of all Welsh text, including the guide and AI Welsh letters.
- List view for records without a location; per-authority staleness on the map.
- Move `planning.db` out of git before launch (repository growth).
