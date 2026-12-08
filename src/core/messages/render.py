"""The renderer: code + named parameters + a requested language → one sentence.

A refusal is a :class:`Refusal` (a key and its parameters); the sentence is
assembled only here, so no caller ever carries a half-built phrase. Missing
key or missing language both land on the English reference catalogue — the only
fallback there is — so a raw key never reaches a user.
"""

import re
from dataclasses import dataclass
from typing import Any

from src.core.messages.catalog_en import CATALOG


@dataclass(frozen=True)
class Refusal:
    """One backend refusal: a stable key and its named parameters."""

    key: str
    params: dict[str, Any]


def render(key: str, params: dict[str, Any], language: str | None) -> str:
    """The sentence for ``key`` in ``language``, in English when it is not covered.

    ``language`` is the base code chosen from the request (see
    :func:`src.api.routes.seam.request_language`); a ``None`` or unknown one
    answers the reference catalogue. A key missing from that language also
    answers English — the only fallback there is.
    """
    # Imported lazily: the package's registry imports this module, so a
    # module-level import here would be a cycle.
    from src.core.messages import CATALOGUES, REFERENCE_LANGUAGE

    catalogue = CATALOGUES.get(language or "", None) or CATALOGUES[REFERENCE_LANGUAGE]
    template = catalogue.get(key) or CATALOG.get(key)
    if template is None:
        # A key no catalogue holds passes through untouched, the way a
        # Refusal carrying a store's own sentence does: the value names the
        # state, it is not catalogue wording to translate.
        return _substitute(key, params)
    return _substitute(template, params)


def _substitute(template: str, params: dict[str, Any]) -> str:
    """``template.format`` with substitution only — no format specs.

    A parameter value is dropped in as-is, ``{id!r}`` still getting its repr
    (the one conversion the refusals use), so a value carrying braces — a
    path, a name — can never be read back as a field.
    """

    def replace(match: re.Match[str]) -> str:
        name = match.group("name")
        if name not in params:
            raise KeyError(name)
        value = params[name]
        return repr(value) if match.group("conversion") == "!r" else str(value)

    pattern = r"\{(?P<name>[A-Za-z_][A-Za-z0-9_]*)(?P<conversion>![ras])?\}"
    return re.sub(pattern, replace, template)


def choose_language(header: str | None, supported: dict[str, Any]) -> str | None:
    """The base code a request asks for, or ``None`` when it names none covered.

    The first tag of an ``Accept-Language`` header (the frontend sends exactly
    one), matched on its base code against the supported set; anything else
    answers ``None`` and the caller falls back to the reference language.
    ``supported`` is any mapping keyed by base code.
    """
    if not header:
        return None
    base = header.split(",")[0].split(";", 1)[0].strip().lower()[:2]
    return base if base in supported else None