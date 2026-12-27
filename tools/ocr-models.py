"""Makes vendor/ocr/rec.onnx and det.onnx out of the published PP-OCRv6 small models.

    pip install onnx numpy
    python tools/ocr-models.py det <det.onnx> vendor/ocr/det.onnx
    python tools/ocr-models.py rec <rec.onnx> <ppocrv6_dict.txt> vendor/ocr/rec.onnx
    gzip -9 -n vendor/ocr/det.onnx vendor/ocr/rec.onnx

Both get their weights stored as 16-bit floats (half the size). The reader also loses its outputs for the 18,600
characters that aren't on a receipt here, mostly Chinese; it prints the ones left, which are CHARS in
js/receipt-worker.js (the first one means "nothing").
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


def only_latin(model, dictionary):
    lines = open(dictionary, encoding="utf8")
    chars = [""] + [line.rstrip("\r\n") for line in lines] + [" "]
    keep, have = [0], set()
    for k, c in enumerate(chars):
        if k and c not in have and (c in " ¢£€©®°½¼¾" or (len(c) == 1 and 33 <= ord(c) < 127)):
            have.add(c)
            keep.append(k)
    graph = model.graph
    for old in list(graph.initializer):
        axis = [a for a, d in enumerate(old.dims) if d == len(chars)]
        if axis:
            cut = np.take(numpy_helper.to_array(old), keep, axis=axis[0]).copy()
            graph.initializer.remove(old)
            graph.initializer.append(numpy_helper.from_array(cut, old.name))
    del graph.value_info[:]
    for out in graph.output:
        dim = out.type.tensor_type.shape.dim[-1]
        dim.Clear()
        dim.dim_value = len(keep)
    print("_" + "".join(chars[k] for k in keep[1:]))


def half(model):
    graph, casts, keep = model.graph, [], []
    for old in graph.initializer:
        a = numpy_helper.to_array(old) if old.data_type == TensorProto.FLOAT else None
        if a is None or a.size <= 64 or np.abs(a).max() >= 60000:
            keep.append(old)
            continue
        keep.append(numpy_helper.from_array(a.astype(np.float16), old.name + "_16"))
        casts.append(helper.make_node("Cast", [old.name + "_16"], [old.name], to=TensorProto.FLOAT, name="w_" + old.name))
    nodes = casts + list(graph.node)
    del graph.initializer[:], graph.node[:]
    graph.initializer.extend(keep)
    graph.node.extend(nodes)


what, source, *more = sys.argv[1:]
model = onnx.load(source)
if what == "rec":
    only_latin(model, more[0])
half(model)
onnx.save(model, more[-1])
