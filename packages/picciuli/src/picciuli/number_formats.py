"""Country number format presets: how user interfaces write amounts.

Amounts are always stored as integers in minor units; a preset only describes
how they are displayed. The `number_format` setting of a book holds the
identifier of one of these presets (see
[`Settings`][picciuli.model.Settings]).

Example:
    >>> from picciuli.number_formats import NUMBER_FORMATS
    >>> NUMBER_FORMATS["eu"].group, NUMBER_FORMATS["eu"].decimal
    ('.', ',')
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final, Literal

__all__ = ["NUMBER_FORMATS", "NumberFormat", "NumberFormatId"]


@dataclass(frozen=True, slots=True)
class NumberFormat:
    """How amounts are written: the thousands group and decimal separators.

    Attributes:
        group: Separator between groups of three digits (for example `","`).
        decimal: Separator placed before the decimal digits (for example
            `"."`).
    """

    group: str
    decimal: str


NUMBER_FORMATS: Final[Mapping[str, NumberFormat]] = {
    # 1,234.50 — United States, United Kingdom, Australia, Canada, ...
    "en": NumberFormat(group=",", decimal="."),
    # 1.234,50 — most of continental Europe: Germany, Italy, Spain, ...
    "eu": NumberFormat(group=".", decimal=","),
    # 1'234.50 — Switzerland.
    "ch": NumberFormat(group="'", decimal="."),
    # 1 234,50 — France, grouping with a narrow no-break space.
    "fr": NumberFormat(group="\u202f", decimal=","),
}

NumberFormatId = Literal["en", "eu", "ch", "fr"]
"""Identifier of a known preset, as a type for API schemas.

It must list exactly the keys of [`NUMBER_FORMATS`][picciuli.number_formats
.NUMBER_FORMATS]; the test in `picciuli.tests.test_budgets` checks that.
"""
