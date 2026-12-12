"""Public intake boundaries preserve normalized text and server-owned decisions."""

from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.schemas.support import Ask, Book, Classify, Close, Reply, Submit


@pytest.mark.parametrize(
    ("contract", "field", "maximum"),
    [
        (Submit, "title", 120),
        (Submit, "description", 2000),
        (Ask, "question", 500),
        (Reply, "supplement", 2000),
        (Classify, "guidance", 500),
        (Close, "reason", 500),
    ],
)
def test_normalized_code_point_limits(contract, field, maximum):
    payload = {
        Submit: {"title": "Help", "description": "Academic guidance"},
        Ask: {"expected_version": 1, "question": "Which major?"},
        Reply: {"expected_version": 1, "supplement": "Mathematics"},
        Classify: {
            "expected_version": 1,
            "guidance": "Select an available time",
            "staff_id": uuid4(),
            "purpose_id": uuid4(),
        },
        Close: {"expected_version": 1, "reason": "Resolved"},
    }[contract]
    for text in ("a", "é" * maximum, "e\u0301" * maximum):
        model = contract.model_validate({**payload, field: "  " + text + "  "})
        assert len(getattr(model, field)) <= maximum
        assert getattr(model, field) == text.replace("e\u0301", "é")
    for text in ("", "   ", "é" * (maximum + 1), "bad\x00value", "bad\tvalue"):
        with pytest.raises(ValidationError):
            contract.model_validate({**payload, field: text})


def test_title_is_one_line_but_description_can_have_paragraphs():
    valid = Submit(title="Support", description="First paragraph\nSecond paragraph")
    assert "\n" in valid.description
    with pytest.raises(ValidationError):
        Submit(title="First\nSecond", description="Help")


@pytest.mark.parametrize("version", [0, True, "1", 1.5, 9007199254740992])
def test_mutation_version_is_a_safe_positive_integer(version):
    with pytest.raises(ValidationError):
        Close(expected_version=version, reason="Resolved")


@pytest.mark.parametrize("field", ["staff_id", "purpose_id", "owner_id", "state"])
def test_booking_cannot_override_the_server_decision(field):
    with pytest.raises(ValidationError):
        Book.model_validate(
            {
                "expected_version": 1,
                "starts_at": "2026-12-20T09:00:00+07:00",
                field: str(uuid4()),
            }
        )


def test_booking_requires_an_explicit_timestamp_offset():
    with pytest.raises(ValidationError):
        Book.model_validate({"expected_version": 1, "starts_at": "2026-12-20T09:00:00"})
