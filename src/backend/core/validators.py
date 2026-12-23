"""Custom validators for the core app."""

from django.core import validators
from django.core.exceptions import ValidationError

import grapheme


def sub_validator(value):
    """Validate that the sub is ASCII only."""
    if not value.isascii():
        raise ValidationError("Enter a valid sub. This value should be ASCII only.")


class GraphemeMinLengthValidator(validators.MinLengthValidator):
    code = "grapheme_min_length"

    def clean(self, x) -> int:
        return grapheme.length(str(x))


class GraphemeMaxLengthValidator(validators.MaxLengthValidator):
    code = "grapheme_max_length"

    def clean(self, x) -> int:
        return grapheme.length(str(x))
