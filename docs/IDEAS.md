# Ideas for Grocial

Ideas collected while building the app, for future work. Move an idea to "In progress" or "Done" when it's picked up.

## Next up
- **Shelf labels of the local stores:** the label scan was worked out on public photos from about 20 chains. Check it on labels from Wegmans, Zubaidah and Al-Aqsa.
- **Price history:** keep every price update and flag deals such as "lowest in 3 months, stock up".
- **Sale prices with end dates:** a sale price reverts to the regular price after its end date.
- **Trip cost per store:** a separate cost for each store (Zubaidah may be farther than Walmart) instead of one cost for every extra store.
- **Weekly vs. monthly mode:** for a big monthly stock-up, raise the minimums automatically.
- **Spoilage warning:** flag when a big bag is cheaper per lb but more than you'd use before it spoils.

## Open questions
- **Savings banner and trip cost:** with a trip cost above $0, should "Saves $X" subtract the extra trips?

## Earlier roadmap notes
- Batch price lookups from the store websites (the stores block automated scraping, so this would go through Claude).
- Share a list with family as plain text, e.g. for WhatsApp.

## Done
- **Shelf label scan:** a photo of one shelf label fills in the product, its everyday name, the price and the pack size.
- **First-time tour:** two welcome cards (stores with + Add a store, the halal rule, an optional ZIP), then a practice list where the savings slider switches the best plan between one and two stores, and a look at the other trip settings. Settings > Help replays it and has how-tos, grouped by need, that point at the real screen.
- **Trip settings:** minimum basket and minimum savings per extra store, trip cost, a store limit and the Zubaidah meat stop, with a 1/2/3-store trade-off on the plan.
- **Saved lists:** keep lists such as "Weekly staples" or "Ramadan", then load or add one with a tap.
- **In-store mode:** a big-text checklist for each store; log what you paid to the budget when done.
- **Monthly budget:** a monthly budget with spending by store, by category and over the last 6 months.
- Halal rule: meat only from Zubaidah. Fish and seafood are exempt and compared at every store.
- Unit dropdown in the shopping list, with every size that fits the product.
- Bags: several bag sizes per store, compared bag to bag.
- **Cheaper pack size:** bags, gallons and egg boxes use the cheapest whole packs that cover the amount, or one size smaller when it is cheaper per unit, and the swap is labelled.
- Regression test suite in `tests/regression.test.js`.
