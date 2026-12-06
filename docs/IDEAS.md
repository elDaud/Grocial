# Ideas for Grocial

Ideas collected while building the app, for future work. Move an idea to "In progress" or "Done" when it's picked up.

## In progress
- **Saved lists:** keep lists such as "Weekly staples" or "Ramadan" and reload one with a tap.
- **In-store mode:** a big-text checklist for each store, to tick items off while shopping.
- **Monthly budget:** set a monthly budget, log what each trip actually cost, and see spending by month and category.

## Next up
- **Scan a receipt:** take a photo after shopping, and Claude reads the prices into the price list (works inside Claude).
- **Price history:** keep every price update and flag deals such as "lowest in 3 months, stock up".
- **Sale prices with end dates:** a sale price reverts to the regular price after its end date.
- **Trip cost per store:** a separate cost for each store (Zubaidah may be farther than Walmart) instead of one cost for every extra store.
- **Spoilage warning:** flag when a big bag is cheaper per lb but more than you'd use before it spoils.

## Open questions
- **Savings banner and trip cost:** with a trip cost above $0, should "Saves $X" subtract the extra trips?

## Earlier roadmap notes
- Batch price lookups from the store websites (the stores block automated scraping, so this would go through Claude).
- Share a list with family as plain text, e.g. for WhatsApp.

## Done
- Halal rule: meat only from Zubaidah. Fish and seafood are exempt and compared at every store.
- Unit dropdown in the shopping list, with every size that fits the product.
- Bags: several bag sizes per store, compared bag to bag (same weight, else nearest).
- Regression test suite in `tests/regression.test.js`.
