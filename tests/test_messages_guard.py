"""The catalogue's two guarantees, checked against the tree itself.

Two guards, each one a way the i18n mechanism could rot:

* **no hard sentence in a refusal** — every ``HTTPException`` the API raises
  takes its ``detail`` either from a **literal string** that is on the
  documented exclusion list below, or from an expression that is not a literal
  (a catalogue ``render`` / ``refusal_*`` call, a relayed ``exc.detail`` — the
  core built the wording). A route that assembles a fresh English refusal fails
  here. The exclusions are exactly the kinds below, each a decision of the spec
  (``docs/10-internationalisation-backend.md``):

  - **the store's ``str(exc)``** (config.py, connection.py, prompt_helpers.py)
    is the settings store's own state sentence — the same one the boot keeps
    and the app bar shows, never catalogue wording to translate.
  - **config.py's ``error`` and ``json.loads(error.json())``** are Pydantic's
    own validation payload (framework 422s stay untranslated, logs only).
  - **hubs.py's three literals** are 5xx availability answers ("the workspace
    hub pool is not available", "MCP hub is not available", "LSP hub is not
    available") — diagnostic lines for a hub that failed to build, outside the
    4xx-with-usage-text the spec translates.

* **the catalogues hold the same shape** — every shipped language holds every
  reference key (acceptance 5: the English fallback stays a *fallback*, never
  the normal mechanism), and each language's template asks for the same
  parameter names as the English one.

The scan reads the checkout the suite runs from (``src/config.py``'s
``PROJECT_ROOT``, the way ``tests/test_workspace_seam.py`` reads its own
guards), so no path is hard-coded here.
"""

import ast
import re
from pathlib import Path

from src import config as config_module
from src.core import messages

REPO_ROOT = Path(config_module.PROJECT_ROOT).resolve()

#: The literal ``detail`` values that are not catalogue wording, keyed by the
#: module that holds them, each with its reason in the module docstring. The
#: guard matches the unparsed literal, so a reformat cannot slip a new one in.
LITERAL_DETAIL_EXCLUSIONS: dict[str, set[str]] = {
    "config.py": {
        # Pydantic's own validation payload, passed through as JSON.
        "json.loads(error.json())",
        # The store's state sentence (one the boot keeps too), not a refusal.
        "str(exc)",
    },
    "connection.py": {"str(exc)"},
    "prompt_helpers.py": {"str(exc)"},
    # The unparsed literal keeps its quotes, so they are spelled here too.
    "hubs.py": {
        "'the workspace hub pool is not available'",
        "'MCP hub is not available'",
        "'LSP hub is not available'",
    },
}

#: Computed ``detail`` expressions that are not catalogue wording, keyed by the
#: module that holds them, each with its reason in the module docstring.
COMPUTED_DETAIL_EXCLUSIONS: dict[str, set[str]] = {
    # Pydantic-shaped answers (reasons in the module docstring): the
    # ValidationError object and its JSON pass-through, and the store's state
    # sentence relayed through ``str(exc)``.
    "config.py": {"error", "json.loads(error.json())", "str(exc)"},
    "connection.py": {"str(exc)"},
    "prompt_helpers.py": {"str(exc)"},
    # The seam's own 422: the value is the sentence ``workspace_refusal``
    # built from the resolver's refusal — the seam's wording by construction.
    "seam.py": {"refusal"},
}

#: Every spelling of the mechanism a route's own wording must come from: the
#: catalogue's ``render``, the seam's ``refusal_*`` helpers, the store's and
#: the core's relayed answers (``exc.detail``, ``exc.detail_object``,
#: ``exc.refusal``), and the module-level builders that render a catalogue key
#: (``_refusal``, ``background_busy_detail``, ``_session_id_refusal``,
#: ``_unknown_agent_mode_detail``). The check is on these **names**, never on
#: the wording around them, so it is not a style test.
DETAIL_VIA = re.compile(
    r"\brender\(|\brefusal_\w+\(|\bexc\.detail(?:_object)?\b|\bexc\.refusal\b"
    r"|\b_refusal\(|\bbackground_busy_detail\(|\b_session_id_refusal\("
    r"|\b_unknown_agent_mode_detail\("
)

PLACEHOLDER_RE = re.compile(r"\{[A-Za-z_][A-Za-z0-9_]*(?:![ras])?\}")


def route_files() -> list[Path]:
    """Every ``*.py`` the API raises from (the routes tree plus ``src/api/auth.py``)."""
    return [
        path
        for path in sorted((REPO_ROOT / "src" / "api").rglob("*.py"))
        if "__pycache__" not in path.parts
    ]


def http_exception_calls(tree: ast.Module) -> list[ast.Call]:
    """Every ``HTTPException(...)`` construction the module raises or re-raises."""
    return [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "HTTPException"
    ]


def detail_of(call: ast.Call) -> ast.AST | None:
    """The ``detail`` argument of an ``HTTPException(...)`` call, if it has one."""
    for keyword in call.keywords:
        if keyword.arg == "detail":
            return keyword.value
    if len(call.args) >= 3:
        return call.args[2]
    return None


class TestNoHardSentenceInARouteRefusal:
    """The cross-check: a refusal's text is catalogue wording or a documented exclusion."""

    def test_a_literal_detail_is_on_the_exclusion_list(self):
        offenders: list[str] = []
        for path in route_files():
            tree = ast.parse(path.read_text(encoding="utf-8"))
            allowed = LITERAL_DETAIL_EXCLUSIONS.get(path.name, set())
            for call in http_exception_calls(tree):
                detail = detail_of(call)
                if (
                    not isinstance(detail, ast.Constant)
                    or not isinstance(detail.value, str)
                    or not detail.value.strip()
                ):
                    continue
                literal = ast.unparse(detail)
                if literal in allowed:
                    continue
                offenders.append(f"{path.name}: line {call.lineno} raises detail={literal}")
        assert offenders == [], (
            "a hard refusal must migrate to the catalogue (key + parameters + "
            "fr/de), or join the documented exclusions:\n" + "\n".join(offenders)
        )

    def test_a_non_literal_detail_goes_through_the_mechanism(self):
        """A computed ``detail`` names the catalogue mechanism or the core's answer.

        The check is on the expression's shape — one recognised call, or a
        relayed ``exc.detail`` — never on its wording, so it is not a style
        test and cannot drift when a sentence is re-worded.
        """
        offenders: list[str] = []
        for path in route_files():
            tree = ast.parse(path.read_text(encoding="utf-8"))
            for call in http_exception_calls(tree):
                detail = detail_of(call)
                if detail is None:
                    continue  # no detail at all: nothing of the route's own reaches the wire
                if isinstance(detail, ast.Constant):
                    continue  # a literal: the exclusion guard above is the one for it
                expression = ast.unparse(detail)
                if expression in COMPUTED_DETAIL_EXCLUSIONS.get(path.name, set()):
                    continue
                if not DETAIL_VIA.search(expression):
                    offenders.append(f"{path.name}: line {call.lineno} — {expression}")
        assert offenders == [], (
            "a computed detail must come from render/refusal_detail/"
            "refusal_sentence or relay exc.detail:\n" + "\n".join(offenders)
        )


def placeholders(template: str) -> set[str]:
    """The parameter names a catalogue template interpolates."""
    return {match.group(0) for match in PLACEHOLDER_RE.finditer(template)}


class TestTheCataloguesHoldTheSameShape:
    """Acceptance 5: the English fallback is a fallback, never the normal path."""

    def test_every_shipped_language_holds_every_reference_key(self):
        for code, catalogue in messages.CATALOGUES.items():
            missing = set(messages.CATALOG_EN) - set(catalogue)
            assert not missing, f"{code} is missing keys: {sorted(missing)}"

    def test_every_language_asks_the_same_parameters(self):
        for code, catalogue in messages.CATALOGUES.items():
            if code == messages.REFERENCE_LANGUAGE:
                continue
            for key, template in messages.CATALOG_EN.items():
                wanted = placeholders(template)
                assert placeholders(catalogue[key]) == wanted, (
                    f"{code}:{key} interpolates {placeholders(catalogue[key])}, "
                    f"the reference asks {wanted}"
                )