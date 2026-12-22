# Receipt reader files

Used only by `js/receipt-reader.js`, downloaded on the first receipt scan and then kept on the device. Nothing here sends anything anywhere.

| File | From | License |
| --- | --- | --- |
| `tesseract.min.js`, `worker.min.js` | [tesseract.js](https://github.com/naptha/tesseract.js) 7.0.0 | Apache-2.0 (`LICENSE.md`), bundled parts in `THIRD-PARTY.txt` |
| `tesseract-core-simd-lstm.wasm.js` | tesseract.js-core 7.0.0 | Apache-2.0 |
| `eng.traineddata.gz` | @tesseract.js-data/eng 1.0.0, `4.0.0_best_int` | MIT package; the data is Tesseract's, Apache-2.0 |

After replacing a file, change `CACHE` in `js/receipt-reader.js`, so devices drop the old copy.
