# Community prices

`data/community-prices.json` is the shared price list every Grocial app loads on start. Each person's newest
reviewed share is one "pack"; the app offers each new pack once for review (the user confirms the product matches)
and stores the prices as that friend's, used only where the user has no price of their own.

```json
{ "grocial": 1, "packs": [ { "grocial": 1, "by": "Ali", "area": "14221", "at": "2026-12-15",
  "stores": [{ "id": "walmart", "n": "Walmart" }],
  "items": [{ "n": "Whole milk", "aka": [], "c": "Dairy", "u": "gal",
              "p": { "walmart": [{ "price": 3.48, "size": 1, "unit": "gal", "at": "2026-12-15" }] } }] } ] }
```

## How submissions get in

Nobody has to do anything. `.github/workflows/merge-prices.yml` runs `tools/merge-prices.js` when a submission
arrives and every 3 hours. It drops junk, leaves out outliers (over 40% from what others report for the same product
at the same store; a price nobody else reports yet is checked against the normal ranges in
`data/price-guide.json`), holds a send that is mostly outliers (label `price-held`), keeps only each person's newest send,
commits the file to `main` and closes each issue with a short report. Apps read the file from GitHub on start and use
its prices silently: every shared product is added to the user's price list once, and at each store the newest
price wins, the user's own or a shared one.

To look at a held send: read the issue, then remove `price-held` to merge it anyway, or close the issue to discard it.
To remove someone's prices: delete their pack from the file.

Never add names, emails or anything beyond what the pack already holds: this file is public.
