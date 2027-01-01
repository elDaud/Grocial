# Grocial

**Grocery smart, spend less.** Grocial compares grocery prices across your stores and tells you where to buy each item on your list so the whole trip costs the least.

**Live app:** https://eldaud.github.io/Grocial/

It starts with four stores (Walmart, Wegmans, Zubaidah Grocery Store and Al-Aqsa Supermarket), and you can add your own. It is a static web app: plain HTML, CSS and JavaScript, with no build step and no dependencies.

## What it does

| Tab | What you do there |
| --- | --- |
| **Plan** | Build a shopping list and get the cheapest plan: one receipt per store, your total, and what you save versus the cheapest single store. A "Fewer stores or lower price?" table compares the best 1, 2, 3 and 4-store plans. Tap a store's price on any item to buy it there instead; the rest is re-optimized around your pick. |
| **In store** | The plan as a big-text checklist, one card per store. Enter sale prices or a store-wide "% off", then log what you paid to the budget. |
| **Price list** | Every product and price, with search and category filters. Add or edit products, and manage your stores. |
| **Budget** | A monthly budget, spending by store and category, and the last 6 months. Logged trips can be edited. |
| **⚙ Settings** | Text size (Small to Extra large), button size (Compact to Extra large) and colours (match the phone, light or dark). Kept on this device only, so a phone and a laptop can differ, and Start over leaves them alone. |

On phones (up to 600 px wide) the tabs are a bar at the bottom of the screen, always in view. Tapping one opens that tab at its top. On wider screens they are in the header.

**Lite and full.** Someone new starts in **Lite**: the same tabs, data and prices with fewer buttons. Settings > Version switches between Lite and Full on each device; anyone who already has saved data stays in Full.

- **Hidden in Lite:** ✎ New price, the second Scan receipt button in store, Share prices, ZIP code, Also called, the reset buttons, button size, and all trip rules but one. Hidden parts are marked `fullonly` in the markup.
- **Shorter in Lite:** each list item is one line (name, store, price, quantity) that opens for its unit, other stores' prices and Remove; tapping a suggestion adds it right away with quantity 1; the Price list has one category menu. The Budget tab is the same in both.
- **Trip rules in Lite:** "an extra store must save at least" starts at $2.50 and can be changed. The rest follow the list (`liteRules` in `js/app.js`): up to 2 stores for 6 items or fewer, 3 for up to 15, 4 above that; the least to buy at an extra store is about 20% of the list's worth, from $5 to $25; no separate trip cost. The full app's own rules are kept but not used in Lite, so the plan can differ between the two.
- **Suggesting Full:** after 10 uses of Lite (30 minutes apart), or once 3 trips are logged, the Plan tab offers the full app. "Not now" asks again 10 uses later.

Other things worth knowing:

- **Categories:** Dairy, Vegetables, Fruits, Cereals, Meats, Spices, Condiments, Snacks and Miscellaneous (for anything that fits none of the others). Typing a product name fills in its category and compare-by unit (Milk gives Dairy, per gallon).
- **Fair comparisons:** each price is turned into a rate per lb, piece, gallon or egg box. A store can have several pack sizes (2 lb and 5 lb bags), and a price can carry a variety label (Gala, Honeycrisp).
- **Trip settings** decide when an extra store is worth the trip. One rule is in view (an extra store must save at least $5); minimum basket ($25), trip cost ($5), store limit (4) and the halal free stop are under **More options**. Each rule can be turned off.
- **Scan receipt** (In store and Budget tabs) reads a photo of a receipt on the device, shows the items for review, then logs the trip and saves the prices you tick. See [Receipt scan](#receipt-scan).
- **Scan label** (In store and Price list tabs) reads the name, price and pack size from a photo of one shelf label, at any store. See [Shelf label scan](#shelf-label-scan).
- **Whole packs, cheapest size:** bags, gallons and egg boxes are bought in whole packs. At each store the plan uses the cheapest way to get at least what you asked for (a 5 lb bag when it costs less than the 4 lb bag on your list, two half gallons when there's no gallon). One size smaller is allowed (4 lb for 5 lb, a dozen for 18, half a gallon for a gallon) only when it's cheaper per lb, egg or gallon than every full-size option. Any swap is labelled on the plan and in the in-store list.
- **Price buttons** under each list item: green is the cheapest, red the priciest, ✓ the store the plan uses, and yellow a store you picked. When the plan skips the cheapest store to save a trip, the item says so.
- **Saved lists** such as "Weekly staples" can be loaded or added to the current list.
- **On a phone,** a sticky bar shows the best plan total and opens the plan in a bottom sheet.
- **Add to Home Screen** works through `manifest.webmanifest` and the icons in `icons/`.

## Stores and the halal-meat rule

The store list is saved data, edited under **Stores** on the Price list tab (or **Edit stores** in the header). You can add, rename, recolour and reorder stores, add a store's website (it gets a Visit button and shows under "Look it up"), untick **Compare** to leave it out of plans, and archive or delete it.

- **Halal meat:** tick **Halal meat** on each store you buy meat from. Products in Meats are only priced at those stores. Zubaidah is ticked by default.
- **Fish and seafood** are halal from any store, so they are compared everywhere.
- **Free halal stop:** when the list has meat, the halal store is a free stop by default: no trip cost, no minimums, and it doesn't count toward the store limit. This is a Trip setting you can turn off.

## Prices

Prices are entered by hand. The app does not scrape Walmart or Wegmans: their sites block automated scraping, and the page can't call other websites. Each product links to a store search so you can check a price and type it in.

- **Add a product** on the Price list tab, or type a new name in the shopping list. Pick a store, enter the price and pack size, then pick another store to add its price.
- **Inside Claude** (when the app runs as a Claude artifact), "Estimate with Claude" fills in typical prices, marked "estimate".
- **In store, two separate edits:** tap a price ("paid today?") for what you paid at the counter, which applies to that trip only and never changes the price list; **✎ New price** is for a shelf price that changed for good, and updates the price list.
- **Your ZIP code** (Price list tab) keeps shared prices local: with a ZIP set, shared prices from another region (different first 3 digits) are left out.

**Home screen tip.** In a phone browser, a small **Install** button left of the ? opens a panel with the browser's install prompt (Android) or the steps to add Grocial by hand (iPhone). It goes away once the app is installed or the panel is closed; **Settings > Help > Add to home screen** opens the panel again. On iPhone the home screen app keeps its own data, so it starts empty: **Copy my data** in the panel and **Paste my data** in the app (offered on its first start, and in Settings > Help) move everything over once. The two copies are separate after that.

### Starter prices

**First-time tour.** A browser with no saved data gets a short tour: two cards, then a practice list from `data/tour-practice.json` where the savings slider switches the best plan between one and two stores. The practice list isn't saved; only a store or ZIP added on the stores card is. It shows once per device (Skip or Done), a friend's share link skips it, and **Settings > Help** replays it. If you change a practice price, update the `[tour]` test that checks the switch point.

`data/starter-prices.json` holds hand-typed prices for first-time users. It is loaded once, when a browser has no saved data yet, and again only when you press **Reset to starter prices** (twice) at the bottom of the Price list tab; that button only shows when the file has items. Reset overwrites the starter products and keeps products you added. The `items` list is empty today; the `example` rows show the format and are never loaded. **Start over** (also twice) erases everything saved on this device.

One row per store price:

```json
{ "name": "Whole milk", "cohort": "Dairy", "store": "Walmart", "price": 3.48, "size": 1, "unit": "gal", "updated": "2026-12-10" }
```

- `store` matches one of your stores by name. `size` is optional (default 1). `label` (a variety) and `compareBy` are optional.
- `unit` is one of: lb, oz, kg, g, each (or piece), bunch, head, dozen, box of 14, box of 18, box of 30, gal, half gal, qt, L, fl oz.
- Rows with the same name become one product; a second row for the same store is another pack size.
- A row with a missing or unknown field is skipped, with a warning in the browser console.

**Easiest way to edit it:** open `tools/price-editor.html` in Chrome or Edge, press **Open file…**, pick `data/starter-prices.json`, make your changes and press **Save to file**. Rows the app would skip are marked in red. In other browsers, use **Download JSON** and replace the file.

## Receipt scan

`js/receipt-reader.js` turns the photo into text on the device with two small networks from [PP-OCRv6](vendor/ocr/README.md) (about 13 MB, downloaded on the first scan and then kept). `js/receipt.js` makes the store, date, items, tax and total out of the text. The "receipt scan" section of `js/app.js` shows them for review. The photo is never uploaded or saved, and nothing is saved before **Save**. It first finds the receipt in the photo and zooms in on it. A clear receipt is read once; when the items don't add up, it is read again larger and the two readings are combined.

- **Unsure lines** are yellow, and a warning shows when the items don't add up to the printed total. The budget uses the printed total; a gap is logged as "Not read from the receipt".
- **A store you don't have:** the review screen asks "Is this a new store?" with the name from the receipt, if it could be read. The store is only added when you say yes and then save. An archived or switched-off store is offered back the same way.
- **Qty** is filled in from the receipt ("2 @ 1.49", "x2", "QTY 2") and the price saved is the price of one. A number in front of the name ("2 WHOLE MILK") is only a guess: the line is yellow and its price isn't ticked.
- **Names on receipts** are put in full words ("WB VIT D MILK" is whole milk) and compared with your own Price list. The built-in lists only say how receipts shorten and describe things ("CHKN", "seedless") and what they are commonly called. A full match is filled in, a likely one is asked ("Is this ...?"), and the rest is left for you.
- **Bought for the first time:** a line that matches nothing gets an everyday name and a variety ("HNYCRSP APPLES 3LB" is Apples, Honeycrisp) and is added when you save; you can change both first. When the name is less sure, one tap adds it ("First time buying it? Add as Cut boards"). Varieties keep their own prices.
- **How much is in the pack** is looked for in this order, and the first that applies is used: the weight or size on the receipt, the size you confirmed before for this name or item number at that store (`settings.scanSizes`, the latest 2,000), and the pack in your Price list when the price is close to it. Without any of them the usual size is only suggested. The price per lb, oz or gal is then compared with the normal range in `data/price-guide.json`. A price is ticked for saving only when the size is sure and the rate is normal; otherwise you're asked once.
- **Your picks are remembered** by name and item number when you save, first for that store and then for any store (`settings.scanNames`, the latest 2,000), also "Not in my Price list". The next receipt uses them first.
- **Any meat:** "CUT MEAT" from a meat counter doesn't say which animal. The line asks "Which meat is it?" every time, and the answer is never remembered for that name.
- **Item numbers:** produce numbers (4011 is bananas) say what an item is. A UPC, such as Walmart prints, finds your earlier pick at any store.
- **Well-known brands** name a product when nothing else on the line does ("CHEERIOS" is Cereal). What something is made of doesn't name it: "FOCACCIA ROASTED TOMATO" is bread, and it isn't filled in as your Tomatoes.
- **Discounts, voids and items on two lines** are put with the item they belong to. Bottle deposits and bag fees count toward the total but aren't items. On receipts with a price and a "You Pay" column, "You Pay" counts.
- **The product picker** under each line opens a search box over the closest matches and then the whole Price list. "Not in my Price list" and "+ Add as a new product" are always there.
- **Save this price** starts ticked for a price that's new at that store or higher than yours. It starts unticked for a lower price or one with a discount (it could be a sale), for a price older than yours, and when the pack size isn't known. The price before a discount is what's saved.
- **An unchanged price** takes the receipt's date when you save, unless yours is already newer.
- **The shopping list:** what's on the receipt is ticked, or taken off the list when the trip is logged. Older receipts leave the list alone unless you tick it.
- **Already logged?** Same store, same day and nearly the same total ($1 or 2%): skip, replace or log anyway.

The rules were worked out and checked with public grocery receipts from [Open Prices](https://prices.openfoodfacts.org) (Open Food Facts, data under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), photos CC BY-SA 4.0) and [receipt-household-lines-odbl](https://huggingface.co/datasets/lxe/receipt-household-lines-odbl) (ODbL). None of those photos or receipts are in this repository.

## Shelf label scan

One photo of one shelf label fills in the product, its everyday name and variety, the price and the pack size. It uses the same text reader and the same naming as the [receipt scan](#receipt-scan), on the device, and nothing is saved before **Save**. `js/label.js` picks the parts out of the text:

- **Price:** the shelf price, not the unit price. Small raised cents ("$3" with a small "27") are found by their shape and read on their own. On a sale label the sale price is used. When no price can be read, the box is empty; the unit price is never used instead.
- **Pack size:** the size printed on the label ("10OZ", "24CT", "2 PACK 96 OUNCES EACH"). Without one it is worked out from the unit price: $3.27 at 32.7¢ per fl oz is 10 fl oz.
- **Name:** store words (aisle numbers, "ROLLBACK", "MEMBER PRICE") are left out, and the rest goes through `js/receipt.js`. Names you pick are remembered for labels and receipts together.
- **Saving:** a price goes to the Price list for the chosen store. Unlike a receipt, a lower price starts ticked. No trip is logged and the shopping list stays. The halal-meat rule applies.
- **Member and sale prices** are missed on some labels, and the regular price is then filled in. Always compare the price with the photo on the review screen.

The rules were worked out on 172 label photos from about 20 US chains on [Open Prices](https://prices.openfoodfacts.org) (Open Food Facts, [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), photos CC BY-SA 4.0). On 99 other labels that were not used for that, 85 prices were right, 4 were left empty, 7 were the regular price instead of the sale price and 3 were wrong. None of those photos are in this repository.

## Feedback from users

**Tell Grocial** on the Settings tab opens a form for ideas, problems and comments, with up to 3 screenshots and an optional name. Notes go to a Google Apps Script that saves them privately in its owner's Google Drive; nobody signs in to send one ([setup](tools/feedback/README.md)). The script's address is `FEEDBACK_URL` near the top of `js/app.js`; leave it empty to turn feedback off.

On every 5th visit, a link at the bottom of every tab (**Let's build this together!**) opens the same form. Visits are counted on the device only, and coming back within 30 minutes is the same visit. To change how often, edit `FB_EVERY` in `js/app.js`.

## Run it locally

```sh
python3 -m http.server     # then open http://localhost:8000
```

Opening `index.html` directly also works, but the starter prices load only over HTTP. Outside Claude, your data is kept in the browser's localStorage. As a Claude artifact, it is saved to your Claude account and syncs across devices.

**GitHub Pages** serves the live app from the root of `main`, so a merge to `main` is a deploy. It takes about a minute. The app checks for a new version when it is opened or brought back to the screen, and reloads itself once if there is one, unless a window is open or something was typed.

## Tests

You need Node and Playwright with Chromium.

```sh
node tests/optimizer.test.js            # store-choice rules (planStores), under a second
node tests/regression.test.js           # full regression suite in a browser, about 2 minutes
node tests/regression.test.js "[bags]"  # one area
node tests/receipt.test.js              # the receipt scan: parser, reader and dialog, under a minute
node tests/label.test.js                # the shelf label scan: parser, reader and dialog, under a minute
node tests/feedback-script.test.js      # the feedback script, under a second
```

Areas: `[math] [halal] [detect] [form] [list] [bags] [saved] [shop] [budget] [table] [variety] [settings] [storage] [ui] [bar] [stores] [feedback] [install] [lite]`. Each case checks exact numbers or state. Add one case for each bug you fix.

**After editing `css/app.css` or a file in `js/`, run `node tools/stamp.js`.** It adds a hash to their links in `index.html` (`js/app.js?v=…`) so phones never mix a new page with an old cached script. The regression suite fails while a stamp is out of date.

## Project layout

```
index.html                 page markup
css/app.css                styles
js/app.js                  app logic (sections listed at the top of the file)
js/optimizer.js            planStores: picks the stores; shared by the app and the tests
js/receipt.js              receipt text to items and total, duplicate check, price rules; pure, shared with the tests
js/label.js                shelf label text to name, price and pack size; pure, shared with the tests
js/receipt-reader.js       photo to text on the device
js/receipt-worker.js       the reading itself, beside the page
vendor/ocr/                the text reader's files, loaded on the first scan
data/starter-prices.json   starter prices for first-time users
data/tour-practice.json    the first-time tour's practice list: fixed prices and trip settings, never saved
tools/price-editor.html    editor for the starter prices file
tools/feedback/            Google Apps Script that saves feedback in Google Drive
tools/stamp.js             cache-busting hashes for index.html
tests/                     optimizer unit tests, Playwright regression suite and helpers
icons/, manifest.webmanifest   logo, favicons and Home Screen icons
docs/IDEAS.md              ideas and roadmap
docs/screenshots/          screenshots
```

## Saved data

Data is stored as JSON documents under these keys (in localStorage, or in the Claude account):

| Key | Holds |
| --- | --- |
| `products/{id}` | `{ name, category, unit, prices, more?, updated }`. `prices` is `{ storeId: { price, size, unit, src, at, label? } }`; `src` is `manual`, `estimate`, `web` or `starter`; `more` holds extra pack sizes. |
| `state/list` | the shopping list: `{ items: [{ id, qty, u? }] }` |
| `state/saved` | saved lists: `{ lists: [{ id, name, items, at }] }` |
| `state/settings` | trip settings: `{ minBasket, minSave, trip, maxStores, on?, zubaidahFixed, area }` |
| `state/shop` | in-store ticks |
| `state/budget` | `{ monthly, trips: [{ id, date, store, amount, note, cats? }] }` |
| `state/stores` | the store list, in display order. Missing means the starting four. Store ids never change, so a rename keeps prices and trips linked. |
| `state/meta` | `{ seeded }`, the date starter prices were loaded |

## Ideas

See [docs/IDEAS.md](docs/IDEAS.md).
