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

The name is optional. Without one the pack is `"by": "Anonymous"` with a random `"id"` made on that device, so two
people without a name don't replace each other's prices and a newer send still replaces the same person's older one.
The id says nothing about the person and is never added to a pack that has a name.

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

## Turning it off, or removing it

**Off for everyone (one line):** set `const COMMUNITY = ... && true` near the top of `js/app.js` to `false`. The app
then never loads this file, never adds shared products, and hides Save together, "From the community", the
"Same product?" question and the shared-prices note. People's saved data is left alone: products added from the
community earlier stay in their price list (without the shared prices). Sharing with friends by link or file is a
separate feature and keeps working. To stop new sends too, disable the "Merge shared prices" workflow under
GitHub **Actions**, and delete or pause the `grocial-inbox` Worker in Cloudflare. Set it back to `true` to undo.

**Removing it for good:** everything that belongs to it, so it can be taken out without touching other work:
- `js/app.js`: the `COMMUNITY` switch, the "community prices" section (`loadCommunity` to `communityFor`), the
  Save together part of "share prices with friends" (`INBOX`, `#shSend`, the thank-you dialog), and the lines that
  call into them (`friendOffers` uses `communityFor`; `renderAll` calls `renderCommunity`; boot calls `loadCommunity`)
- `index.html`: `#shSend`, `#shComm`, `#commAsk`, `#commBox`, the `#thanks` dialog; `css/app.css`: their styles
- `data/community-prices.json`, `data/price-guide.json`, `tools/merge-prices.js`, `tools/price-inbox/`,
  `.github/workflows/merge-prices.yml`, `wrangler.jsonc`, and the `[share]` community tests
