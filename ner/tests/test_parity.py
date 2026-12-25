"""Parity with the reference detectors, on the real models. Runs inside the image (`docker build --target test ./ner`).

The golden file holds what the lab's reference code answered for invented texts. Here the service must answer the same
spans (scores within a rounding tolerance) and the names the reference covers must be covered after the UTF-16 conversion.
Without the models on disk (a plain checkout) the class is skipped with that reason: build the image to run it.
"""
import json
import os
import unittest
from pathlib import Path

from ner_service.api import detect
from ner_service.offsets import slice_utf16, to_utf16

MODELS = Path(os.environ.get("NER_MODELS_DIR", "/opt/ner"))
GOLDEN = json.loads((Path(__file__).parent / "golden_synthetic.json").read_text())["cases"]


@unittest.skipUnless((MODELS / "bertimbau").is_dir(), f"model files not found in {MODELS}: build the image to run the parity test")
class Parity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from ner_service.detectors import Detectors

        cls.detectors = Detectors(MODELS, threads=int(os.environ.get("NER_THREADS", "2")))

    def test_the_detectors_answer_the_same_spans_as_the_reference(self):
        for case in GOLDEN:
            if not case["text"].strip():
                continue
            got = self.detectors.predict(case["text"])
            for model, expected in case["spans"].items():
                with self.subTest(case=case["id"], model=model):
                    self.assertEqual([(s, e) for s, e, _ in got[model]], [(s, e) for s, e, _ in expected])
                    for (_, _, a), (_, _, b) in zip(got[model], expected):
                        # The spans must be identical. The confidence of the int8 BERT model moves by about 0.02 between
                        # operating systems and thread counts (0.74 against 0.758 measured), so the arbiter's thresholds
                        # must keep a margin of at least that much and be re-measured on the production CPU.
                        self.assertAlmostEqual(a, b, delta=0.03)

    def test_the_api_answers_in_utf16_and_covers_every_expected_name(self):
        items = [{"id": c["id"], "text": c["text"]} for c in GOLDEN]
        answer = detect({"items": items}, self.detectors, "test")
        self.assertEqual([i["id"] for i in answer["items"]], [c["id"] for c in GOLDEN])
        for case, item in zip(GOLDEN, answer["items"]):
            with self.subTest(case=case["id"]):
                text = case["text"]
                covered = set()
                for spans in item["models"].values():
                    for span in spans:
                        covered.update(range(span["start"], span["end"]))
                        self.assertTrue(slice_utf16(text, span["start"], span["end"]).strip())
                utf16 = text.encode("utf-16-le")
                for surface in case["expect_covered"]:
                    at = text.find(surface)
                    start = len(text[:at].encode("utf-16-le")) // 2
                    units = len(surface.encode("utf-16-le")) // 2
                    letters = [i for i in range(start, start + units) if utf16[2 * i:2 * i + 2].decode("utf-16-le").isalpha()]
                    self.assertTrue(all(i in covered for i in letters), f"name not covered in {case['id']}")

    def test_the_api_offsets_equal_the_reference_offsets_converted(self):
        for case in GOLDEN:
            if not case["text"].strip():
                continue
            item = detect({"items": [{"id": "x", "text": case["text"]}]}, self.detectors, "test")["items"][0]
            for model, expected in case["spans"].items():
                with self.subTest(case=case["id"], model=model):
                    want = sorted((s, e) for s, e, _ in to_utf16(case["text"], expected))
                    self.assertEqual([(s["start"], s["end"]) for s in item["models"][model]], want)

    def test_a_note_without_names_has_no_spans_and_a_long_note_is_covered_end_to_end(self):
        by_id = {c["id"]: c for c in GOLDEN}
        for quiet in ("no_name", "clinical_terms_no_name"):
            item = detect({"items": [{"id": "x", "text": by_id[quiet]["text"]}]}, self.detectors, "test")["items"][0]
            self.assertEqual(item["models"], {"bertimbau": [], "noharm": []}, quiet)
        long_case = by_id["long_note_window_boundary"]
        self.assertGreater(len(long_case["text"]), 900)
        self.assertEqual(len(long_case["expect_covered"]), 2)


if __name__ == "__main__":
    unittest.main()
