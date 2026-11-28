# Published Zina event data

`events.json` holds public event details, EUR budget targets in integer cents, and donation amount options. `qrcodes/<event-id>/<amount-cents>.<extension>` holds each uploaded Erste QR image.

Organizer uploads use the GitHub Git Data API to commit event metadata and images together. The site’s organizer dialog accepts a GitHub fine-grained personal access token restricted to this repository with Contents read/write permissions. The token is held only in memory for the current page; signing out or reloading clears it. No token belongs in this directory, source code, or the published site.

Only upload payment QR images intended to be public. Do not upload bank statements, login credentials or donor details.
