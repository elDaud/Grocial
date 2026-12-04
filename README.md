# Grocial

Grocial is a grocery cost optimizer. It compares prices across Walmart, Wegmans, Zubaidah Grocery Store and Al-Aqsa Supermarket, and tells you where to buy each item on your shopping list.

## Features

- **Plan my shopping:** build a shopping list and get the cheapest store for each item, grouped into one receipt per store. It shows your total, how much you save compared with the cheapest single store, and what the list costs at each store on its own. A trip-cost slider adds a cost for each extra store, so you can choose fewer trips over the lowest price.
- **Add a product:** enter a name and the category and unit are filled in for you (Milk gives Dairy and per gallon, Eggs give Dairy and per box of 12). Enter each store's price and package size, and the app works out the rate per lb, per piece, per gallon or per egg box. It converts oz, kg, g, dozen, qt, L, ml and other sizes.
- **Price list:** the full list of products and prices, with search, category filters (Dairy, Vegetables, Fruits, Cereals, Meats) and the cheapest rate highlighted. Each row can be edited, deleted or added to your list.
- **Halal meat:** products in Meats only ever use Zubaidah's price.
- **Store links and estimates:** each product gets quick links to search Walmart and Wegmans. An optional "Estimate with Claude" button fills in typical prices, marked "estimate" until you confirm them.

## How to run

The whole app is one self-contained file, `index.html`, with no build step and no dependencies.

- **Hosted on Claude:** the app is published as a Claude artifact. When it runs there, your products, list and settings are saved to your account and sync across devices. The Claude-only features (saved data, category guesses for unusual names, price estimates) only work there.
- **Locally:** open `index.html` in any browser, or serve the folder with `python3 -m http.server` and go to http://localhost:8000. Outside Claude, data is saved in the browser's localStorage, and the Claude estimate and suggestion features are hidden.
- **GitHub Pages:** enable Pages for this repository (Settings, Pages, deploy from the `main` branch, root folder) to host the local version.

## Testing

`tests/regression.test.js` holds the regression suite (133 cases: optimizer math, the add/edit form and auto-detect, list, price table, storage and mobile layout). Every case once exposed a bug or guards behaviour that is easy to break. Run it after every change to `index.html`:

```
node tests/regression.test.js            # everything, about 7 minutes
node tests/regression.test.js "[form]"   # one section: [optimizer], [form] or [ui]
```

It needs Node and Playwright with Chromium. Add a case for each new bug you fix.

## Data model

- `products/{id}` stores `{ name, category, unit, prices: { walmart|wegmans|zubaidah|alaqsa: { price, size, unit, src, at } }, updated }`. `unit` is the compare-by unit (`lb`, `each`, `gal`, `box12`, `box18`). `src` is `manual`, `estimate` or `web`.
- `state/list` stores `{ items: [{ id, qty }] }`, with quantities in the product's compare-by unit.
- `state/settings` stores `{ trip, area }`.

## Why prices aren't pulled automatically

The page runs in a sandbox that can't make requests to other websites, and Walmart and Wegmans block automated scraping. Prices are entered by hand, estimated, or looked up by Claude and written into the data.

## Roadmap ideas

- Batch price lookups from the store websites
- Sale prices with end dates, and a price history for each item
- Saved lists you can reuse (such as weekly staples)
- An in-store checklist mode
