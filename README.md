# Store check

Reads a store's public pages and reports what could get its products or account stopped by Google Shopping.

- `npm install`, then `npm test` to run the tests
- `npm run scan -- mystore.com` to check one store from a computer
- `netlify/functions/scan.mts` is the web address `/api/scan`

Settings on Netlify (never in the code):

- `POSTHOG_KEY` and `POSTHOG_HOST`: analytics

Each finding is `problem` (conflicts with a published Google rule), `improve` or `confirm` (only the owner can tell).
A page that did not load is never reported as missing.

## Website and payments

`site/` is the source. `npm run build` writes `dist/`, which Netlify publishes. `node test/e2e/run.ts` rehearses a whole purchase in Chrome with a made-up store and a stand-in for Whop.

Settings on Netlify (never in this repository):

- `WHOP_API_KEY`, `WHOP_REPORT_PLAN` (starts with `plan_`), `WHOP_WEBHOOK_SECRET` (starts with `ws_`). Until all three are set, the site collects emails instead of selling.
- `WHOP_API_BASE`: `https://sandbox-api.whop.com/api/v1` for test payments. Leave it unset for real ones.
- `CONTACT_EMAIL`, `OPERATOR`, `SITE_URL`: shown on the legal pages.
- `LAUNCHED`: `1` opens the site to search engines. The build fails if the three details above are missing.
- `POSTHOG_KEY`: anonymous counts. Without it nothing is counted.

On Whop, the webhook address is `/api/whop`, API version v1, event `payment.succeeded`.
