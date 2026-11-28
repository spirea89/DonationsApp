# Zina donations

Public frontend: https://spirea89.github.io/DonationsApp/

A Zina-branded event donation app using uploaded Erste payment QR images. It does not connect to the NGO bank account or generate payment QR codes.

## Participant flow

1. Choose a published amount, such as €10, €15 or €20.
2. Click **Show QR** to reveal the matching image uploaded by Zina.
3. Scan it in a banking app, verify the recipient and amount, and send the transfer.
4. Click **Payment done**. The shared remaining budget decreases by the chosen amount. Other participants see updated totals within five seconds.

Selecting an amount, viewing a QR image, or scanning it does not count as payment. **Payment done is a participant's own confirmation, not bank verification.** Accidental retries use a stable identifier so they count only once. This does not prevent someone from deliberately making false reports. Keep bank records as the source of truth. The app does not collect donor names or generate donation receipts.

## GitHub storage and organizer uploads

- Event budgets and published amount options: `data/events.json`.
- Original uploaded QR images: `data/qrcodes/<event-id>/<amount-cents>-<content-hash>.<extension>`.
- Each organizer publish creates one Git commit containing both event metadata and the QR image files. Concurrent updates use a non-forced branch update to prevent overwriting someone else's work.
- Every push to `main` triggers `.github/workflows/deploy-pages.yml` to test, build and publish the frontend. Changes may take a few minutes to appear publicly.

On the GitHub Pages site, **Organizer access** accepts an organizer's own GitHub fine-grained personal access token, restricted to `spirea89/DonationsApp` with **Contents: read and write**. The token is used directly against GitHub, held only in page memory, and cleared by sign-out or reload. It is never committed, sent to participants or sent to the contribution backend. The authenticated account must have write access to the repository. Branch protection can require an alternative publishing workflow.

Use **Create event** to enter the title, date, target budget, actual NGO account holder, valid Austrian IBAN and a unique payment reference. Upload the Erste QR for each amount (PNG, JPEG or WebP, up to 1 MB each, one to six amounts). The app does not decode QR images: independently check that every uploaded code contains the matching amount, recipient, IBAN and reference. **Manage amounts & QR codes** replaces the published choices without erasing contribution records.

The repository is public. Event details, recipient information, IBANs and uploaded QR images are public. Never upload bank statements, passwords or donor information. No real bank details or test donation records are seeded by the application.

## Shared contribution backend

GitHub Pages serves static files and cannot accept anonymous database writes. A Cloudflare Worker/D1 backend at `https://donations-app-spirea.grassybrass6.chatgpt.site` stores the shared participant-confirmed totals. The GitHub Pages build's public configuration contains this URL, never credentials.

- `GET /api/public/totals`: aggregate contribution totals only.
- `POST /api/public/events/:id/contributions`: records a participant confirmation after validating the event and amount against the public GitHub event catalog. Repeating a contribution identifier does not count twice.
- CORS permits the GitHub Pages origin `https://spirea89.github.io`; organizer-only legacy endpoints still require a separate server-side `ADMIN_TOKEN`.
- SQL migrations live in `drizzle/`; append migrations instead of editing applied files.
- Browser storage remembers each participant's pending/completed contribution identifier for retry protection. It does not hold the shared budget database.

Existing legacy server-created events remain in their separate database. They are not automatically copied to GitHub. Do not record the same participant-reported transfer again as a separate organizer-confirmed payment, as that would double-count it. Payment corrections, refunds and bank reconciliation are not implemented.

## Local development and checks

Requires Node.js 22.13 or newer. No package installation is needed.

```sh
npm test
npm run dev
npm run build
npm run build:pages
```

`npm run dev` serves the original server-backed development mode at http://127.0.0.1:3000. It creates an ignored `.dev.vars` organizer key and stores local SQLite data in ignored `.data/`. Local development data is separate from production and is never published.

`npm run build:pages` emits the public static artifact in `dist/pages/`, including only the frontend and public `data/` files. `npm run build` emits the contribution Worker at `dist/server/index.js`. `.openai/hosting.json` retains its existing Sites backend identity. The GitHub Pages workflow deploys the frontend only; publish Worker changes separately through the backend's Sites deployment workflow.

Tests cover exact money amounts, IBAN checksums, organizer authorization, published QR/amount pairing, duplicate confirmation prevention, shared totals, CORS, non-forced GitHub publishing and Pages output syntax. Production deployments start with no events until the organizer publishes real event details and QR files.
