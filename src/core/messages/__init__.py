"""Backend refusals: stable codes + parameters, rendered in the request's language.

One refusal is one **key**; the key's English sentence in :mod:`.catalog_en` is
the reference wording. Adding a language is one new catalogue module plus one
line in :data:`CATALOGUES` — no route changes. A missing key or a language not
covered here falls back to English, so a raw key is never user-facing.

This module also carries the request's language itself
(:func:`current_language` / :func:`enter_language`): the core layers that build
refusals without seeing a connection (``editorfs``, ``termhub``) read it from
here, entered by the API layer beside the workspace scope.
"""

import contextvars

from src.core.messages.catalog_de import CATALOG as CATALOG_DE
from src.core.messages.catalog_en import CATALOG as CATALOG_EN
from src.core.messages.catalog_es import CATALOG as CATALOG_ES
from src.core.messages.catalog_fr import CATALOG as CATALOG_FR
from src.core.messages.render import Refusal, choose_language, render

#: The shipped catalogues, base code → sentences. The reference catalogue is
#: English (:data:`CATALOG_EN`) and is also the fallback for every gap.
CATALOGUES: dict[str, dict[str, str]] = {
    "en": CATALOG_EN,
    "fr": CATALOG_FR,
    "de": CATALOG_DE,
    "es": CATALOG_ES,
}

#: The reference language, and the only fallback there ever is.
REFERENCE_LANGUAGE = "en"

#: The language the connection in progress asked for. ``None`` — outside a
#: request, and every request of a language not shipped — is the reference
#: language, the only fallback there is.
_LANGUAGE: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "nojae_request_language", default=None
)


def current_language() -> str | None:
    """The language the connection in progress asked for, ``None`` for English."""
    return _LANGUAGE.get()


def enter_language(language: str | None):
    """Enter ``language`` for the calls in progress.

    Returns a callable that restores the outer answer — the contextvar's token
    is the reset, wrapped so a caller never has to know that.
    """
    token = _LANGUAGE.set(language)
    return lambda: _LANGUAGE.reset(token)


__all__ = [
    "CATALOGUES",
    "CATALOG_EN",
    "REFERENCE_LANGUAGE",
    "Refusal",
    "choose_language",
    "current_language",
    "enter_language",
    "render",
]