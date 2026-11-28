# Gather — DonationsApp

Event fundraising for an Austrian NGO using its Erste bank account. Each event has a EUR budget, an uploaded Erste payment QR image, and its own payment reference. Participant pages show confirmed totals, the amount still needed, and whether the budget is covered. An event display mode works on a projector or shared screen.

## Current payment tracking

**Erste is not connected.** Organizers record payments only after checking that they have arrived in the NGO bank account. All participant pages poll the shared database every five seconds. A QR scan or a donor’s claim never increases the total. No payment is initiated by this app.

Automatic bank reconciliation is a separate integration. Erste’s Austrian account-information APIs and ErsteConnect are documented at https://developers.erstegroup.com/. Eligibility, account access, consent and available refresh frequency need to be established for the NGO. Do not collect George passwords in this application. A future server-side adapter should match booked EUR credits to the event payment reference, store a bank-provided unique transaction ID, and handle refunds and reversals. The UI must distinguish bank-synced totals from organizer-confirmed totals.

## Run locally

Requires Node.js 22.13 or newer, with `node:sqlite`. No package installation is needed.

```sh
npm run dev
```

Open http://127.0.0.1:3000. The first run creates `.dev.vars` containing a random `ADMIN_TOKEN`. Read that file and paste the value into **Organizer access**. The file and `.data/` are ignored by Git. The organizer key is kept only in the browser’s session storage and is removed when signing out.

1. Create an event with the NGO account holder, a valid Austrian IBAN, a EUR target and a unique event reference.
2. Upload an event-specific payment QR from Erste (PNG/JPEG/WebP, at most 1 MB).
3. Independently scan and verify the QR matches the account holder, IBAN, reference and intended donation amount. The app validates the image type but does not decode QR contents.
4. Share the event link. Local links are accessible only on your machine; use a deployed instance for participants.
5. After confirming a booked payment in the bank, use **Record payment** with its unique bank transaction reference. Duplicate transaction IDs are rejected across all events.

Local data persists in `.data/gather.sqlite`. Hosted and local databases are separate. The development server binds to loopback and does not provide production identity headers.

```sh
npm test
npm run build
```

## Architecture and deployment

- Responsive, dependency-free HTML/CSS/JavaScript in `src/index.html`.
- Cloudflare Worker in `src/worker.js`, compiled with the page into `dist/server/index.js`.
- Cloudflare D1 binding `DB`; SQL migrations in `drizzle/`. Schema changes require a new migration. Applied migrations must not be edited.
- Hosting identity in `.openai/hosting.json`. Sites provisions the database and applies packaged migrations.
- Set the server-side secret `ADMIN_TOKEN` before deployment. Never put it in Git, browser code, or the hosting manifest. Local development and production should use different keys.
- Writes require the organizer bearer key, with a same-origin browser check. No secret or bank transaction reference is returned by participant endpoints.
- Totals use integer cents. Event references and bank transaction references are unique. Participant endpoints do not expose donor names or individual payments.
- Polling errors show a stale-data notice. No fake or seeded donations are included.

The initial Sites deployment is owner-private. Sharing an event URL does not override that access policy. Participant access must be explicitly configured before a real event. A public deployment exposes event titles, dates, descriptions, recipient names, IBANs, references, QR images, contribution counts and aggregate totals; the organizer key still protects writes. Organizer keys should only be shared with trusted operators.

The MVP supports creation and confirmed-payment entry. Event editing, payment corrections, bank imports, automated reconciliation, multi-organizer accounts, donation receipts, and refunds are not yet implemented. Double-check entries before confirming. Keep bank records as the source of truth.

## Checks

The test suite covers amount precision, Austrian IBAN checksums, event/date/image validation, unauthorized and cross-origin writes, shared totals, overfunding, duplicate transaction rejection, missing events, and absence of transaction references in public data. Browser QA should cover creating an event, uploading a QR, recording a payment, display mode and mobile layouts.
