"""Contract of POST /v1/detect: validation, limits and the response, with no I/O.

Request : {"items": [{"id": "<1..64 chars>", "text": "<1..20000 chars>"}]}   (1..32 items, 100000 chars in total)
Response: {"version": 1, "revision": "<service+models>", "items": [{"id": ..., "models": {
            "bertimbau": [{"start": 0, "end": 5, "score": 0.97}], "noharm": [...]}}]}

- Items come back in request order. Both model keys are ALWAYS present: a missing key is a failure,
  an empty list is "this model saw no name". The client must treat anything else as an error.
- `start`/`end` are UTF-16 code units, end exclusive: `text.slice(start, end)` in JavaScript.
- Errors are {"error": "<code>"} with a fixed code. Text is never echoed.
"""
from __future__ import annotations

from dataclasses import dataclass

from . import CONTRACT_VERSION
from .detectors import MODEL_NAMES
from .offsets import to_utf16


@dataclass(frozen=True)
class Limits:
    max_items: int = 32
    max_text_chars: int = 20_000
    max_total_chars: int = 100_000
    max_id_chars: int = 64
    max_body_bytes: int = 1_000_000


class ApiError(Exception):
    """An answer the client must not mistake for a result. `code` is a fixed label, never data."""

    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status, self.code = status, code


def validate(payload, limits: Limits) -> list[tuple[str, str]]:
    """Checked (id, text) pairs, or ApiError."""
    if not isinstance(payload, dict) or set(payload) != {"items"}:
        raise ApiError(400, "invalid_request")
    items = payload["items"]
    if not isinstance(items, list) or not items:
        raise ApiError(400, "invalid_request")
    if len(items) > limits.max_items:
        raise ApiError(400, "too_many_items")
    seen, out, total = set(), [], 0
    for item in items:
        if not isinstance(item, dict) or set(item) != {"id", "text"}:
            raise ApiError(400, "invalid_request")
        item_id, text = item["id"], item["text"]
        if not isinstance(item_id, str) or not 1 <= len(item_id) <= limits.max_id_chars or item_id in seen:
            raise ApiError(400, "invalid_id")
        if not isinstance(text, str):
            raise ApiError(400, "invalid_request")
        if len(text) > limits.max_text_chars:
            raise ApiError(400, "text_too_long")
        try:
            text.encode("utf-8")  # a lone surrogate (broken JS string) cannot be tokenized or answered safely
        except UnicodeEncodeError:
            raise ApiError(400, "invalid_text") from None
        total += len(text)
        if total > limits.max_total_chars:
            raise ApiError(400, "total_too_long")
        seen.add(item_id)
        out.append((item_id, text))
    return out


def detect(payload, detectors, revision: str, limits: Limits = Limits()) -> dict:
    """Validate, run every model over every text and shape the answer. Raises ApiError on a bad request."""
    pairs = validate(payload, limits)
    answered = []
    for item_id, text in pairs:
        found = detectors.predict(text) if text.strip() else {name: [] for name in MODEL_NAMES}
        if set(found) != set(MODEL_NAMES):
            raise RuntimeError("detector_contract")  # becomes a generic 500: never a partial answer
        models = {}
        for name in MODEL_NAMES:
            spans = sorted(to_utf16(text, found[name]))
            models[name] = [{"start": s, "end": e, "score": round(float(score), 3)} for s, e, score in spans]
        answered.append({"id": item_id, "models": models})
    return {"version": CONTRACT_VERSION, "revision": revision, "items": answered}
