# Zina event donation desk

Live website: https://spirea89.github.io/DonationsApp/

A simple donation desk for **one laptop at an event**. No login, API key, GitHub token or bank connection is required.

## Set up an event

1. Open the site in the browser you will use on your event laptop.
2. Click **Create event**.
3. Enter the name, event date and budget.
4. Choose donation amounts, such as €10, €15 and €20. Upload the matching payment QR images generated in Erste (PNG/JPEG/WebP, up to 1 MB each).
5. Verify each QR contains the correct amount and NGO account details, then click **Save event**.
6. Click **Start donor mode** to hide the setup controls. **Event setup** brings them back; this is a display toggle, not a security lock.

## At the donation desk

Each donor uses the same laptop:

1. Select the amount to donate.
2. Click **Show QR** and scan it using their own phone’s banking app.
3. Complete the bank transfer on the phone.
4. Click **Paid** on the laptop. The remaining budget decreases by the selected amount.
5. Click **Next donor** to prepare for the next person.

Clicking an amount or showing its QR does not change the budget. Double-clicking Paid or refreshing the page does not count the same donor session twice. Contributions can exceed the goal, but the remaining budget never becomes negative. Paid is a donor’s confirmation; the app does not verify receipt with the bank.

## Delete events or reset the balance

In **Event setup**, the selected event has **Reset balance** and **Delete event** buttons. They are hidden in donor mode.

- **Reset balance** clears recorded donations and the current donor session, restoring the full original budget. Event details and QR images stay saved.
- **Delete event** removes the event from the active list.
- Both actions ask for confirmation and show an **Undo** button afterwards, including after a page refresh. Undoing a reset also keeps any new donations recorded since that reset.

## Where data is saved

Event settings, uploaded QR images and recorded donations are saved in **IndexedDB in this browser on this laptop**. They survive page refreshes and closing/reopening the browser. They are not uploaded to GitHub or a remote backend, and another device or browser will have its own separate data.

Use a normal browser window. Clearing website data, using private browsing, or switching browser/device can make the saved data unavailable. Click **Backup** to download a JSON copy containing events, QR images and donation records. **Restore backup** adds missing events on another browser and never overwrites an event already saved there.

The site itself is published through GitHub Pages. The previous shared backend remains as legacy source but is not used by this frontend. No participant information is sent to those services.

## Development

Requires Node.js 22.13 or newer for the retained legacy backend tests; the donation desk itself runs entirely in a browser.

```sh
npm test
npm run dev
npm run build:pages
```

The preview runs at http://127.0.0.1:3000. Its browser storage is separate from the live site. GitHub Pages deploys `dist/pages` through `.github/workflows/deploy-pages.yml` on every push to `main`.

Local app source: `src/local-store.js` (validation, calculation and browser persistence), `src/app.js` (donor/setup interface), `src/index.html` and `src/styles.css` (Zina branding).
