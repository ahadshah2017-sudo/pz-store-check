# Store check

Reads a store's public pages and reports what could get its products or account stopped by Google Shopping.

- `npm install`, then `npm test` to run the tests
- `npm run scan -- mystore.com` to check one store from a computer
- `netlify/functions/scan.mts` is the web address `/api/scan`

Settings on Netlify (never in the code):

- `SCAN_KEY`: private key that returns every finding and skips analytics
- `FULL_RESULTS`: `1` shows every finding to everyone. For testing only; remove before launch
- `POSTHOG_KEY` and `POSTHOG_HOST`: analytics

Each finding is `problem` (conflicts with a published Google rule), `improve` or `confirm` (only the owner can tell).
A page that did not load is never reported as missing.
