# Setting up and running the site

Notes for whoever runs Planning Map Cymru. For what the map does, see [README.md](README.md).

## Hosting

A Cloudflare Worker named `planningmapcymru`, connected to this repository (Workers Builds, deploy command `npx wrangler deploy`). `wrangler.jsonc` publishes only the `site` folder as static files. Every push to `main`, including the nightly data commit, redeploys the site.

## Letter writer and Google sign-in

`site/comment.html` drafts a comment letter with Workers AI (`worker/index.js`). People must
sign in first, with Google (`worker/auth.js`) or a 6-digit email code (`worker/account.js`).
Both use the same `__Host-pmc_session` cookie, and the same email address is the same person.
Kept in the `planningmapcymru-usage` KV store: one record per person, `user:a<hash of email>`
(email, how they signed in, first/last use, letters drafted, saved applications with their last
seen status, email-updates choice; deleted 12 months after last use) and daily counts. Limits: `DAILY_CAP` letters a day in total,
`USER_DAILY_CAP` per person, 3 a minute per internet address. See `site/privacy.html`.

Setup (once):
1. Google Cloud console: create a project, set up the OAuth consent screen (External, scopes
   `openid` and `email`), then create an OAuth client ID of type "Web application" with the
   authorised redirect URI `https://<site address>/auth/google/callback`.
2. Cloudflare dashboard > Workers & Pages > planningmapcymru > Settings > Variables and
   Secrets: add three secrets, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `SESSION_SECRET`
   (a long random string, e.g. from a password manager). Use type "Secret" so deploys keep them.
3. Email codes: add a fourth secret, `RESEND_API_KEY`, from resend.com (an API key with sending
   access for planninghelp.cymru). Without it the email option is hidden and only Google shows.

## Supporters (Stripe)

After 15 different applications a visitor sees a thank-you with two ways to support the map: £6 a
month, or £50 once for 12 months. After 30, the link to the council's site asks for support, for
applications beyond the first 30. Everything else stays free. `site/support.js` counts (in the
visitor's browser only) and shows the notices; `worker/support.js` talks to Stripe.

It is off until both secrets below exist. To switch it off again, first cancel the monthly
subscriptions in Stripe (deleting a secret does not stop Stripe taking payments), then delete either secret.

1. Stripe dashboard > Settings > Billing > Customer portal: allow customers to cancel, at the end of
   the billing period, then save. Turn off changing plans. "Manage support" needs this.
2. Stripe dashboard > Billing > Revenue recovery > Retries: if all retries for a failed payment fail,
   cancel the subscription.
3. Stripe dashboard > Workbench > Webhooks > Create an event destination: your account, payload format
   **Snapshot** (not Thin), API version `2026-12-16.endive`, webhook endpoint `https://map.planninghelp.cymru/api/stripe/webhook`
   with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`
   and `charge.refunded`. Copy its signing secret.
4. Cloudflare dashboard > Workers & Pages > planningmapcymru > Settings > Variables and Secrets: add
   `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, both of type "Secret".

To try it with Stripe's test cards first, run `npx wrangler deploy --env test`. That makes a separate
copy, `planningmapcymru-test`, with its own store and secrets (`SESSION_SECRET`, `RESEND_API_KEY` and
the two Stripe secrets from a Stripe sandbox). Never put test keys on the live Worker.

Refunds are made in Stripe. A full refund of the £50 ends that person's support. For a monthly
supporter, cancel the subscription as well as refunding.

Prices and limits: `PLANS` in `worker/support.js`; `OFFER_AT` and `WALL_AT` in `site/support.js`. The
wording in `site/support.js` also mentions the prices and the 30.

Tests: `node --test tests/*.test.mjs` and `python3 -m unittest discover tests`.

## Saved applications and email updates

- `site/account.js` and `site/account.css` add the Account button, the sign-in dialog, a bookmark
  Save button on each card and list row, and a Saved view in the sidebar. Saves made before
  signing in are kept in the browser (`pmc-saved`) and added to the account on sign-in.
- `worker/account.js`: email-code sign-in (codes hashed, single use, 10 minutes, 5 tries; 5 code
  emails per address and 20 per internet address an hour), the saved list (up to 200), the
  account panel actions (sign out, delete) and the email updates.
- Email updates are built but switched off. To turn them on: set `ALERTS` to `"true"` in
  `wrangler.jsonc` and uncomment the `triggers` line there (Mondays at 08:00 UTC). The weekly job
  reads `applications.geojson` and emails people who ticked the box when a saved application
  changes status or is about to close. Every email has an unsubscribe link.
- Tests: `node --experimental-detect-module --test test/` (KV and Resend are mocked; no emails
  are sent).

## Blog

`https://map.planninghelp.cymru/blog`. 40 posts, English only, in `blog/posts/` in the order they go out.
`.github/workflows/blog.yml` publishes the next one twice a day until none are left.

- To change a post, edit its file in `blog/posts/` and commit to `main`. Published posts are rebuilt.
- `{topic.hmo.n}` and similar are figures from `blog/stats.json`, worked out by `blog/stats.py` from `planning.db`.
- To pause: GitHub > Actions > Blog posts > "..." > Disable workflow.
- Posts that name Lle Architects carry a line saying the two are connected (`DISCLOSURE` in `build_blog.py`). Keep it.
- To make the name a link once its site is live, set `LLE_URL` in `build_blog.py`.
