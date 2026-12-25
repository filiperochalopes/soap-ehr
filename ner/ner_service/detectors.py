"""The two detectors. Offsets returned here are code points; api.py converts them to UTF-16.

This is the reference logic that reproduced the spike's cached predictions on 1233 real notes
(docs/labs/ner-spike-nomes.md); keep behaviour identical unless the parity test says otherwise.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

MODEL_NAMES = ("bertimbau", "noharm")


class Detectors:
    """BERTimbau-large NER (HAREM, int8) and the NoHarm anony runtime. Both on CPU, loaded once."""

    WORD = re.compile(r"[\w\-]+", re.UNICODE)
    CHUNK = 900  # characters per BERT window: keeps each piece under the 512-token limit

    def __init__(self, models_dir: str | Path, threads: int | None = None):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.np = np
        root = Path(models_dir)
        folder = root / "bertimbau"
        cfg = json.loads((folder / "config.json").read_text())
        self.id2label = {int(k): v for k, v in cfg["id2label"].items()}
        self.tok = Tokenizer.from_file(str(folder / "tokenizer.json"))
        self.tok.no_padding()
        self.tok.enable_truncation(max_length=512)
        options = ort.SessionOptions()
        if threads:  # a container limited to N CPUs still sees every core: without this ONNX oversubscribes
            options.intra_op_num_threads = int(threads)
            options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(folder / "onnx/model_quantized.onnx"), sess_options=options,
                                            providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.session.get_inputs()}

        package = root / "noharm" / "noharm-anony-onnx"
        sys.path.insert(0, str(package))
        from anony_onnx_runtime import Pacote  # shipped inside the NoHarm package, MIT

        self.noharm = Pacote.carrega(str(package), variante="fp32", threads=threads)

    @staticmethod
    def chunks(text: str, limit: int = CHUNK):
        out, start = [], 0
        while start < len(text):
            end = min(len(text), start + limit)
            if end < len(text):
                cut = max(text.rfind("\n", start, end), text.rfind(". ", start, end))
                end = cut + 1 if cut > start else end
            out.append((start, end))
            start = end
        return out

    def _bert_spans(self, text: str):
        np = self.np
        enc = self.tok.encode(text)
        feed = {"input_ids": np.array([enc.ids], dtype=np.int64), "attention_mask": np.array([enc.attention_mask], dtype=np.int64)}
        if "token_type_ids" in self.inputs:
            feed["token_type_ids"] = np.zeros_like(feed["input_ids"])
        logits = self.session.run(None, feed)[0][0]
        ex = np.exp(logits - logits.max(-1, keepdims=True))
        probs = ex / ex.sum(-1, keepdims=True)
        labels, conf = probs.argmax(-1), probs.max(-1)
        spans, cur = [], None
        for (s, e), lid, p in zip(enc.offsets, labels, conf):
            if s == e:
                continue
            label = self.id2label[int(lid)]
            if label.endswith("PESSOA"):
                if cur is None or label.startswith("B-"):
                    if cur:
                        spans.append(cur)
                    cur = [s, e, [float(p)]]
                else:
                    cur[1] = e
                    cur[2].append(float(p))
            elif cur:
                spans.append(cur)
                cur = None
        if cur:
            spans.append(cur)
        words = [(m.start(), m.end()) for m in self.WORD.finditer(text)]
        out = []
        for s, e, ps in spans:
            for ws, we in words:  # cover the whole word: half a name would still leak
                if ws < e and we > s:
                    s, e = min(s, ws), max(e, we)
            out.append((s, e, round(sum(ps) / len(ps), 3)))
        return out

    def predict(self, text: str) -> dict[str, list[tuple[int, int, float]]]:
        """{model: [(start, end, confidence)]} in code points. Both keys are always present."""
        bert = []
        for a, b in self.chunks(text):
            bert += [(s + a, e + a, sc) for s, e, sc in self._bert_spans(text[a:b])]
        # The NoHarm runtime inserts ". " before each line break and answers in that "plain" text: map back.
        mapa = []
        for i, c in enumerate(text):
            if c == "\n":
                mapa += [i, i]
            mapa.append(i)
        noharm = [(mapa[x["ini"]], mapa[x["fim"] - 1] + 1, float(x["score"]))
                  for x in self.noharm.spans_do_texto(text) if x["prod"]]
        return {"bertimbau": bert, "noharm": noharm}
