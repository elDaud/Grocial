# Grocial

Grocial is a grocery cost optimizer (tagline: "Grocery smart, spend less"). It compares prices across Walmart, Wegmans, Zubaidah Grocery Store and Al-Aqsa Supermarket, and tells you where to buy each item on your shopping list.

## Features

- **Plan my shopping:** build a shopping list and get the cheapest store for each item, grouped into one receipt per store.
  - As you type a product, matching products from the price list appear under the box with their cheapest price. Tap one to pick it. A name that isn't in the price list offers "+ Add" to the price list.
  - Under each item, a small price button for every store that has a price: light green is the cheapest, light red the priciest, and yellow (with a ✓) the store the plan uses. Tap another store to buy that item there; tap it again, or "Use the best plan", to let the plan choose. A picked store is always used, whatever the trip rules say, and the In store checklist follows it.
  - It shows your total, how much you save compared with the cheapest single store, and what the list costs at each store on its own.
  - **On a phone** (or any screen up to 900 px wide, where the plan sits under the list), a dark bar above the list stays at the top of the screen while you scroll: "Best plan $15.30 · 3 stores", with the cheapest single store under it ("Walmart only $16.40") when that costs more. It updates as each item is added.
    - Tap it to see the plan by store in a sheet from the bottom: each store's items and subtotal. ✕, a tap above the sheet, or Escape closes it; "See full plan" jumps to the full plan below.
    - After you tap a store's price for an item, that pick is fixed and the other items are re-optimized around it. The bar then reads "Your plan $15.80 · 3 stores, +$0.50 vs best ($15.30)" with a "1 manual" count and a Reset button that puts every item back on its best store. In the sheet, picked items are marked "manual".
    - The desktop layout has no bar: the plan is already beside the list.
  - A "Fewer stores or lower price?" table shows the best plan with 1, 2, 3 or 4 stores, trip costs included, which one your settings pick, and why the others were skipped.
- **Stores** (top of the Price list tab, or "Edit stores" in the header): the store list is saved data, not code.
  - Add a store by typing its name. It gets its own id and colour and is compared from then on.
  - Rename, recolour, move up or down, and add an optional search link (`https://…{q}…`) used by "Look it up" in the product form.
  - Untick **Compare** to keep a store's prices but leave it out of plans and screens.
  - Tick **Halal meat** on every store you buy halal meat from. Meat (not fish) is bought only at those stores.
  - **Archive** a store that has prices or budget trips (restorable, prices kept); **Delete** an empty one.
  - With more than 5 stores, the price table shows 5 store columns plus "Other stores", and each list item shows its 4 cheapest stores plus "+N".
  - Stores with prices for only part of your list are named under the plan total.
- **Trip settings** (a dropdown under the shopping list): rules for when an extra store is worth the trip. Each rule has a checkbox to turn it off.
  - Minimum basket per extra store (default $25): a second or third store is used only if this much of your list is bought there.
  - Minimum savings per extra store (default $5, in 50-cent steps): a store is used only if it saves at least this much over buying those items at your other stores.
  - Trip cost per extra store (default $5), for gas and time.
  - Most stores in one trip (1 to 3, default 3).
  - The halal meat store as a free stop when the list has meat (default on): no trip cost, no minimums, and it doesn't count toward the limit. With several halal stores, the plan picks one as the free stop; a second one in the same plan counts like any other store.
  - A store that is the only one with a price for an item is always used.
- **Units:** type a product, enter the quantity and pick a unit. The unit starts on the product's usual one and lists every size that fits:
  - eggs: boxes of 12, 14, 18 or 30, or single eggs
  - weight: lb, oz, kg or g
  - liquids: gal, half gal, qt, L or fl oz
  - pieces: pieces, dozen or packs of 6
- **Bags:** a store can sell a product in several sizes (e.g. 2 lb and 5 lb bags of oranges).
  - You can buy by the bag.
  - Each store is priced by its bag of the same weight. If it has none, its nearest smaller or bigger bag is used.
- **Varieties:** give any price a variety label (e.g. Gala or Honeycrisp at Walmart). In the shopping list you can then pick that exact variety, and it's bought at that store at that price.
- **Add a product** (at the top of the Price list tab; typing a new product in the shopping list opens it too):
  - Enter a name, and the category and compare-by unit are filled in (Milk gives Dairy and per gallon, Garam masala gives Spices).
  - Pick a store in the Store dropdown and enter its price and pack size; pick another store to add its price. The rate per lb, piece, gallon or egg box is worked out, each store's rate shows in the dropdown, and a line under the form sums up every store.
  - Categories: Dairy, Vegetables, Fruits, Cereals, Meats, Spices and Condiments (sauces, pickles, oils and vinegar).
- **Saved lists:** save the current list by name (such as "Weekly staples"), then Load it to replace your list or "+ Add" it to what's there.
- **In store:** the plan as a big-text checklist, one card per store, to tick off while shopping. Ticks survive a reload.
  - Sale prices: tap an item's price and type what you paid, or tap "% off today?" on a store for a store-wide discount. Store totals, "In cart" and "saved $X" update. Sale prices only affect today's trip and budget, never the regular price list, and they clear once the trip is logged.
  - When you're done, "Paid at" starts on the ticked items at each store (a store with nothing ticked starts empty, so it isn't logged). Log it to the budget; each trip is split by category in proportion to what you paid.
- **Budget:** set a monthly budget and see:
  - what you've spent and what's left, as an amount per day
  - spending by store and by category
  - the last 6 months
  - Trips can also be logged by hand.
  - Any logged trip can be edited (✎): change the date, store or note, remove an item that was logged by mistake, or add tax or an extra item. The total and the category split follow the entries. ✕ deletes the whole trip.
- **Price list:** every product and price, with search, category filters and the cheapest rate highlighted. Each row can be edited, deleted or added to your list.
- **Halal meat:** products in Meats only use Zubaidah's price. Fish and seafood are halal from any store and are compared everywhere.
- **Starter prices:** a first-time user starts with the prices in `data/starter-prices.json` instead of an empty list.
  - The file is loaded once, when the browser (or the Claude account) has no saved data yet. After that, every product can be edited or deleted like any other.
  - "Reset to starter prices" at the bottom of the Price list tab (tap twice) puts the starter products back, overwriting edits to them. Products you added yourself stay.
- **Store links and estimates:**
  - Each product links to a Walmart and a Wegmans search.
  - Inside Claude, an optional "Estimate with Claude" button fills in typical prices, marked "estimate".

## Files

```
index.html               page markup
css/app.css              styles
js/app.js                app logic (sections listed at the top of the file)
data/starter-prices.json starter prices for first-time users, typed by hand
tools/price-editor.html  a page for adding, fixing and deleting starter prices
js/optimizer.js          picks the stores: one pure function, planStores, used by the app and the tests
tests/harness.js         Playwright helpers for the tests
tests/regression.test.js the regression suite (Playwright)
tests/optimizer.test.js  unit tests for planStores (Node only, under a second)
docs/IDEAS.md            ideas and roadmap
icons/                   logo, favicon and phone icons (grocial-icon.svg is the master; banner logos in light and dark)
manifest.webmanifest     name and icons for "Add to Home Screen"
```

## How to run

There is no build step and there are no dependencies.

- **Hosted on Claude:** the app is published as a Claude artifact.
  - There, your products, list and settings are saved to your account and sync across devices.
  - Saved data, category guesses for unusual names and price estimates only work there.
- **Locally:** open `index.html` in a browser, or run `python3 -m http.server` and go to http://localhost:8000. Data is saved in the browser's localStorage.
- **GitHub Pages:** turn on Pages for this repository (Settings, Pages, deploy from `main`, root folder).

## Testing

`tests/regression.test.js` is a small suite of precise cases (65) for the behaviour that matters most:
- unit conversion and totals
- the halal rule
- auto-detect
- the product form
- shopping-list units
- bag matching
- saved lists
- the in-store checklist
- the budget
- the price list
- varieties
- trip settings
- storage and bad data
- layout
- the phone plan bar and its bottom sheet

Each case checks exact numbers or exact state. Run it after every change:

```
node tests/regression.test.js            # everything, about 2 minutes
node tests/regression.test.js "[bags]"   # one area: [math] [halal] [detect] [form] [list] [bags] [saved] [shop] [budget] [table] [variety] [settings] [storage] [ui] [bar] [stores]
node tests/optimizer.test.js             # the store-choice rules (planStores), under a second
```

It needs Node and Playwright with Chromium. Add one precise case for each new bug you fix.

After changing `css/app.css`, `js/app.js` or `js/optimizer.js`, run `node tools/stamp.js`. It stamps their links in `index.html` with a hash of each file (`js/app.js?v=…`), so a phone never mixes a new page with an old cached script; the tests fail while a stamp is out of date.

## Data model

- **`products/{id}`** stores `{ name, category, unit, prices, more?, updated }`.
  - `unit` is the compare-by unit: `lb`, `each`, `gal`, `box12` or `box18`.
  - `prices` is `{ walmart|wegmans|zubaidah|alaqsa: { price, size, unit, src, at, label? } }`.
  - `src` is `manual`, `estimate`, `web` or `starter`.
  - `more` is optional, `{ store: [ { price, size, unit, src, at } ] }`, and holds a store's extra sizes.
- **`state/list`** stores `{ items: [{ id, qty, u? }] }`.
  - `u` is the size bought, such as `box of 18`, `qt` or `bag:4` (a 4 lb bag).
  - It is left out when it is the product's default unit.
- **`state/settings`** stores `{ minBasket, minSave, trip, maxStores, on?, zubaidahFixed, area }`. A missing rule uses its default; `on: { trip: false }` turns a rule off.
- **`state/saved`** stores `{ lists: [{ id, name, items, at }] }`, where `items` has the same shape as the shopping list.
- **`state/shop`** stores `{ checked: { productId: true } }`, the in-store ticks.
- **`state/budget`** stores `{ monthly, trips: [{ id, date, store, amount, note, cats? }] }`.
  - `date` is a local `YYYY-MM-DD`.
  - `cats` splits the amount by category for trips logged from the in-store checklist.
- **`state/stores`** stores `{ stores: [{ id, name, color, on?, archived?, tags?, search?, estimate? }] }`, in display order.
  - Missing means the starting four (Walmart, Wegmans, Zubaidah tagged `halal-meat`, Al-Aqsa), so nothing is migrated.
  - `id` never changes, so prices, list picks and budget trips stay linked through a rename. `on: false` = not compared; `archived` = the date it was archived.
- **`state/meta`** stores `{ seeded }`, the date the starter prices were loaded for this account, so they load only once.

## Why prices aren't pulled automatically

The page runs in a sandbox that can't make requests to other websites, and Walmart and Wegmans block automated scraping. Prices are entered by hand, estimated, or looked up by Claude and written into the data.

## Ideas

See [docs/IDEAS.md](docs/IDEAS.md).

## Starter prices file

`data/starter-prices.json` has one row per store price in `items` (the `example` rows are never loaded):

```json
{ "name": "Whole milk", "cohort": "Dairy", "store": "Walmart", "price": 3.48, "size": 1, "unit": "gal", "updated": "2026-12-10" }
```

- `cohort`: Dairy, Vegetables, Fruits, Cereals, Meats, Spices or Condiments. `store`: Walmart, Wegmans, Zubaidah or Al-Aqsa.
- `unit`: lb, oz, kg, g, each (or piece), dozen, box of 18, gal, half gal, qt, L or fl oz. `size` is optional (default 1), e.g. `5` with `lb` for a 5 lb bag.
- `updated` becomes the price's date; `label` (optional) is a variety; `compareBy` (optional) overrides the compare-by unit.
- **Easiest way to edit it:** open `tools/price-editor.html` in Chrome or Edge, press "Open file…", pick `data/starter-prices.json`, then add, edit or delete prices and press "Save to file". Rows with a problem the app would skip are marked in red. In other browsers, use "Download JSON" and replace the file. Unsaved changes are kept in the browser if you close the tab.
- Rows with the same name become one product. A second row for the same store is another size of it.
- A row with a missing or unknown field is skipped (a warning appears in the browser console).
- Prices are typed by hand. Nothing in the app calls the store websites.
- When publishing the app (e.g. as a Claude artifact), include `data/starter-prices.json` with the other files.
