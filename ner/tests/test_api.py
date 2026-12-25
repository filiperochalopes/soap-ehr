"""Contract tests with fake detectors: no model needed. Invented text only."""
import re
import unittest

from ner_service.api import ApiError, Limits, detect, validate
from ner_service.detectors import MODEL_NAMES


class FakeDetectors:
    """Marks the words in `names` for 'bertimbau' and the capitalized word after 'Dr.' for 'noharm'."""

    def __init__(self, names=("Zolmo",)):
        self.names, self.calls = names, []

    def predict(self, text):
        self.calls.append(text)
        bert = [(m.start(), m.end(), 0.9) for n in self.names for m in re.finditer(n, text)]
        noharm = [(m.start(1), m.end(1), 0.7) for m in re.finditer(r"Dr\. (\w+)", text)]
        return {"bertimbau": bert, "noharm": noharm}


def run(payload, detectors=None, limits=Limits()):
    return detect(payload, detectors or FakeDetectors(), "rev1", limits)


def error_of(payload, limits=Limits()):
    try:
        run(payload, limits=limits)
    except ApiError as exc:
        return exc
    raise AssertionError("expected an ApiError")


class Response(unittest.TestCase):
    def test_shape_order_and_both_model_keys(self):
        out = run({"items": [{"id": "b", "text": "Veio Zolmo."}, {"id": "a", "text": "Sem nomes."}]})
        self.assertEqual((out["version"], out["revision"]), (1, "rev1"))
        self.assertEqual([i["id"] for i in out["items"]], ["b", "a"])
        for item in out["items"]:
            self.assertEqual(set(item["models"]), set(MODEL_NAMES))
        self.assertEqual(out["items"][0]["models"]["bertimbau"], [{"start": 5, "end": 10, "score": 0.9}])
        self.assertEqual(out["items"][1]["models"], {"bertimbau": [], "noharm": []})

    def test_offsets_are_utf16(self):
        text = "😀 Veio Zolmo."
        span = run({"items": [{"id": "x", "text": text}]})["items"][0]["models"]["bertimbau"][0]
        self.assertEqual(text.encode("utf-16-le")[2 * span["start"]:2 * span["end"]].decode("utf-16-le"), "Zolmo")

    def test_spans_are_sorted_and_scores_rounded(self):
        class Unsorted:
            def predict(self, text):
                return {"bertimbau": [(10, 12, 0.123456), (0, 2, 0.9)], "noharm": []}
        spans = run({"items": [{"id": "x", "text": "x" * 30}]}, Unsorted())["items"][0]["models"]["bertimbau"]
        self.assertEqual([(s["start"], s["score"]) for s in spans], [(0, 0.9), (10, 0.123)])

    def test_blank_text_is_answered_without_running_the_models(self):
        detectors = FakeDetectors()
        out = run({"items": [{"id": "x", "text": "  \n\t "}]}, detectors)
        self.assertEqual(out["items"][0]["models"], {"bertimbau": [], "noharm": []})
        self.assertEqual(detectors.calls, [])

    def test_a_detector_that_drops_a_model_is_an_error_never_a_partial_answer(self):
        class Partial:
            def predict(self, text):
                return {"bertimbau": []}
        with self.assertRaises(RuntimeError):
            run({"items": [{"id": "x", "text": "Veio Zolmo."}]}, Partial())


class Validation(unittest.TestCase):
    def check(self, payload, code, status=400, limits=Limits()):
        exc = error_of(payload, limits)
        self.assertEqual((exc.status, exc.code), (status, code))

    def test_structure(self):
        for bad in (None, [], "x", {}, {"items": []}, {"items": "x"}, {"items": [{"id": "a"}]},
                    {"items": [{"id": "a", "text": "t", "extra": 1}]}, {"items": [{"id": "a", "text": 5}]},
                    {"items": [1]}, {"items": [{"id": "a", "text": "t"}], "other": 1}):
            self.check(bad, "invalid_request")

    def test_ids(self):
        for bad in ("", "x" * 65, 7, None):
            self.check({"items": [{"id": bad, "text": "t"}]}, "invalid_id")
        self.check({"items": [{"id": "a", "text": "t"}, {"id": "a", "text": "u"}]}, "invalid_id")

    def test_limits(self):
        lim = Limits(max_items=2, max_text_chars=10, max_total_chars=15)
        self.check({"items": [{"id": str(i), "text": "t"} for i in range(3)]}, "too_many_items", limits=lim)
        self.check({"items": [{"id": "a", "text": "x" * 11}]}, "text_too_long", limits=lim)
        self.check({"items": [{"id": "a", "text": "x" * 9}, {"id": "b", "text": "x" * 9}]}, "total_too_long", limits=lim)
        self.assertEqual(len(validate({"items": [{"id": "a", "text": "x" * 10}]}, lim)), 1)

    def test_a_lone_surrogate_is_refused(self):
        self.check({"items": [{"id": "a", "text": "Veio \ud800 Zolmo"}]}, "invalid_text")

    def test_errors_never_carry_the_text(self):
        secret = "Zolmo Idenor 123.456.789-09"
        for payload in ({"items": [{"id": "a", "text": secret * 1000}]}, {"items": [{"id": "a", "text": secret, "x": 1}]},
                        {"items": [{"id": "a", "text": "\ud800" + secret}]}):
            exc = error_of(payload, Limits(max_text_chars=100))
            self.assertNotIn("Zolmo", str(exc) + exc.code + repr(exc.args))


if __name__ == "__main__":
    unittest.main()
