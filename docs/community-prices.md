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

## Merging submissions (for you or an agent)

New sends arrive as GitHub issues labelled `price-submission`, with the pack in a ```json block. For each open one:

1. Parse the JSON. Skip it (close with a comment) if it isn't `grocial: 1` or has no items.
2. Drop entries the app would drop anyway: price or size not above 0, or over 10,000; units it doesn't know.
3. Look for outliers: a rate more than 40% away from the same product at the same store in other packs is most often a
   wrong size or unit. Remove those entries and say so in the PR.
4. Replace any existing pack with the same `by` (a person's newest share wins). If two different people use the
   same name, add their area or an initial to `by`.
5. Set `at` to the send date if it's missing. Keep the file sorted by `by`.
6. Open one PR that updates `data/community-prices.json`, listing each issue it closes (`Closes #n`). Merge after
   a look; every app picks it up on its next open.

Never add names, emails or anything beyond what the pack already holds: this file is public.
