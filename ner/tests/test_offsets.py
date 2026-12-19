"""Offsets: code points (Python) to UTF-16 units (JavaScript). Invented text only."""
import unittest

from ner_service.offsets import slice_utf16, to_utf16, utf16_prefix


class Utf16Offsets(unittest.TestCase):
    def test_plain_text_is_unchanged(self):
        self.assertEqual(to_utf16("Veio com Zolmo.", [(9, 14, 0.9)]), [(9, 14, 0.9)])

    def test_an_emoji_before_the_name_shifts_it_by_one_unit_per_emoji(self):
        """Two emoji are 2 code points but 4 UTF-16 units: a mask applied at the Python offset would start 2 characters early."""
        text = "😀😀 Veio com Zolmo."
        start = text.index("Zolmo")
        (s, e, _), = to_utf16(text, [(start, start + 5, 0.9)])
        self.assertEqual((s - start, e - s), (2, 5))  # shifted by the two emoji, same length
        self.assertEqual(slice_utf16(text, s, e), "Zolmo")

    def test_a_span_that_contains_an_emoji_grows(self):
        text = "Zul 😀 Zolmo"
        (s, e, _), = to_utf16(text, [(0, len(text), 1.0)])
        self.assertEqual((s, e), (0, len(text) + 1))

    def test_prefix_has_one_entry_more_than_the_text_and_starts_at_zero(self):
        p = utf16_prefix("a😀b")
        self.assertEqual(p, [0, 1, 3, 4])

    def test_combining_accents_are_separate_units_and_stay_aligned(self):
        text = "Ube\u0301lia veio"  # e + combining acute: 2 code points, 2 UTF-16 units
        (s, e, _), = to_utf16(text, [(0, 7, 1.0)])
        self.assertEqual(slice_utf16(text, s, e), "Ube\u0301lia")

    def test_extra_fields_are_kept(self):
        self.assertEqual(to_utf16("ab", [(0, 1, 0.5, "x")]), [(0, 1, 0.5, "x")])


if __name__ == "__main__":
    unittest.main()
