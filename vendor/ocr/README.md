# Receipt reader files

Used only by `js/receipt-reader.js` and `js/receipt-worker.js`, downloaded on the first receipt scan (about 13 MB) and then kept on the device. Nothing here sends anything anywhere.

| File | From | License |
| --- | --- | --- |
| `det.onnx.gz` | PP-OCRv6 small, finds the print. [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), in ONNX form from the `rapidocr` 3.10.1 package | Apache-2.0 (`LICENSE-PaddleOCR.txt`) |
| `rec.onnx.gz` | PP-OCRv6 small, reads it. Same source | Apache-2.0 |
| `ort.wasm.min.js`, `ort-wasm-simd-threaded.*` | [onnxruntime-web](https://github.com/microsoft/onnxruntime) 1.31.1 | MIT (`LICENSE-onnxruntime.txt`) |

Both networks are changed: their weights are stored as 16-bit floats, and `rec.onnx` only knows the 105 characters in `js/receipt-worker.js`, not the 18,710 of the original. `tools/ocr-models.py` does that.

The three big files are zipped with `gzip -9 -n` (25 MB before) and unzipped on the device, which changes nothing in them.

After changing a file here or `js/receipt-worker.js`, change `CACHE` in `js/receipt-reader.js`, so devices drop the old copy.
