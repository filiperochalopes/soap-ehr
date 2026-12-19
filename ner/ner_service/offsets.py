"""Offsets: Python counts code points, JavaScript counts UTF-16 code units.

They differ as soon as the text has a character outside the Basic Multilingual Plane (an emoji, some
symbols). The service answers in UTF-16 units so the app can slice with `text.slice(start, end)` and
replace spans without any conversion of its own. Getting this wrong would shift every mask after the
emoji by one character and leave the end of a name unmasked.
"""
from __future__ import annotations


def utf16_prefix(text: str) -> list[int]:
    """prefix[i] = UTF-16 length of text[:i], for i in 0..len(text)."""
    prefix = [0] * (len(text) + 1)
    total = 0
    for i, ch in enumerate(text):
        total += 2 if ord(ch) > 0xFFFF else 1
        prefix[i + 1] = total
    return prefix


def to_utf16(text: str, spans):
    """[(start, end, ...)] in code points -> same tuples in UTF-16 units (extra fields kept)."""
    prefix = utf16_prefix(text)
    return [(prefix[s], prefix[e], *rest) for s, e, *rest in spans]


def slice_utf16(text: str, start: int, end: int) -> str:
    """What JavaScript's text.slice(start, end) returns."""
    raw = text.encode("utf-16-le")
    return raw[2 * start:2 * end].decode("utf-16-le", errors="strict")
