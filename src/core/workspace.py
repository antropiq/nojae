"""What a workspace **is**: the folder a request is about, and nothing else.

The folder is a **value**: a request names one, the API resolves it here, and
every path-resolving surface under ``src/core`` reads the answer back from here
rather than from process-wide state — which is what lets two browser tabs work
on two folders.

Two things it owns, and is the only place that owns them:

* **what a workspace is** — :class:`Workspace`, a canonical absolute root, and
  :func:`resolve`, the one validator that decides whether a piece of text names
  one. Shape, existence and the restricted-roots deny-list are answered here;
  the **per-path** read/write verdicts stay in :mod:`src.core.editorfs.policy`,
  which is a different question about a folder already admitted.
* **which workspace a call is about** — :func:`scope` / :func:`current_root`, a
  :class:`contextvars.ContextVar`. That is the whole mechanism: FastAPI runs a
  sync route in a worker thread that inherits a **copy** of the caller's context,
  so a scope entered in the request's context is visible inside the route and
  cannot leak into a concurrent one. Two requests, two folders, no shared state.

**There is no default scope.** Reading :func:`current_root` outside one is an
error, never the installation folder: no surface falls back to a different
folder.

Two placeholders must not be confused, and :func:`src.config.provided_env_values`
is where they are handed to the declaration expansion:

* ``${NOJAE_PATH_LOCATION}`` means **the folder being served** — the scope, so a
  tab on A gets A's connectors;
* ``${PROJECT_ROOT}`` means **the installation**, always, in every workspace.

Core only: no FastAPI, no browser concerns, and no import of ``src.api``. The
deny-list lives in ``lsphub.discovery`` and the containment compare in
``editorfs.policy``, both of which import *this* module, so both are imported
lazily inside the one function that asks.
"""

import contextvars
import os
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from src import config


class WorkspaceNotScoped(RuntimeError):
    """The seam was asked which folder, inside no scope.

    Named so a caller can tell "nobody said which workspace" from "the workspace
    that was said is not a folder" (:func:`resolve` answers the second with a
    sentence, never by raising). A surface reached outside a scope has **no**
    folder rather than the installation one or a previous request's.
    """


class Workspace:
    """A resolved workspace: one canonical absolute root, and nothing else.

    Deliberately thin. The policy, the cached tree answers and the hubs all
    *hang off* the root — they are not the workspace, and holding them here
    would make this object a second owner of state that already has one (the
    per-root caches key on the resolved root, so a second workspace gets its own
    entry with no change here).

    ``root`` is ``realpath`` with ``~`` already expanded, so two spellings of one
    folder — through a symlink, with a trailing ``.``, with a home reference — are
    one workspace and one cache key.
    """

    __slots__ = ("root",)

    def __init__(self, root: str) -> None:
        self.root = root

    def __eq__(self, other: object) -> bool:
        return isinstance(other, Workspace) and other.root == self.root

    def __hash__(self) -> int:
        return hash(self.root)

    def __repr__(self) -> str:
        return f"Workspace({self.root!r})"


def canonical(text: str) -> str:
    """The one canonical form a folder is held in: ``realpath``, ``~`` expanded.

    Public because the hub pool keys on the same answer: two spellings of one
    folder must be one entry there exactly as they are one workspace here, or
    ``~/proj`` and ``/home/me/proj`` would get two sets of connectors.
    """
    return os.path.realpath(os.path.expanduser((text or "").strip()))


def installation() -> str:
    """The **installation** directory — the app's own checkout, not a workspace.

    Read through ``config.PROJECT_ROOT`` at call time, so a patched value (a test
    does exactly that) moves the answer — the convention every other path answer
    in this app follows.

    Three things ask this question and must agree on one answer: it is the folder
    a new tab lands on, the folder :func:`is_self_workspace` compares a workspace
    against (the app's own built-in rules apply **only** while the workspace *is*
    the installation), and the value ``${PROJECT_ROOT}`` expands to in a
    declaration. It is never a workspace chosen by a request.
    """
    return os.path.realpath(str(config.PROJECT_ROOT))


# --- the request-scoped workspace ---------------------------------------------

_CURRENT_ROOT: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "nojae_workspace_root", default=None
)


@contextmanager
def scope(root: str) -> Iterator[Workspace]:
    """Enter the workspace ``root`` names, for as long as the block runs.

    The API enters it once per request (``src/api/routes/seam.py``) and nothing else
    does: a scope is the answer to "which folder is this call about", so the
    request that carries the field is the only thing entitled to set it.

    ``root`` is canonicalised here, so a caller may hand it any spelling of a
    folder it already validated. Nesting is fine and each exit restores the
    outer answer — that is what the token is for, and why an exception inside
    the block cannot leave the scope set.
    """
    entered = Workspace(canonical(root))
    token = _CURRENT_ROOT.set(entered.root)
    try:
        yield entered
    finally:
        _CURRENT_ROOT.reset(token)


def current_root() -> str:
    """The folder the call in progress is about.

    The scope's answer when one is entered, and :class:`WorkspaceNotScoped`
    outside one. Never the installation folder as a guess — a wrong folder is
    worse than no answer, because every path below it would resolve *somewhere*.
    """
    root = _CURRENT_ROOT.get()
    if root is not None:
        return root
    raise WorkspaceNotScoped(
        "no workspace is in scope: the seam answers 'which folder' only for a "
        "request that named one (see src/core/workspace.py)"
    )


def current_workspace() -> Workspace:
    """:func:`current_root` as the object the core surfaces hand to each other."""
    return Workspace(current_root())


def provided_path_location() -> str:
    """What ``${NOJAE_PATH_LOCATION}`` expands to: **the folder being served**.

    A declaration read for a workspace expands to *that* workspace, which is what
    makes one declaration file correct in two tabs at once. It is the scope and
    nothing else, so outside one this raises like every other read of the seam —
    the boot seeds and the hub scans all run inside the pool's scope.

    ``${PROJECT_ROOT}`` is **not** this: it keeps meaning the installation, in
    every workspace, and the two must never converge.
    """
    return current_root()


# --- the one validator ---------------------------------------------------------

#: The four refusals, in the order they are asked. Each names the folder and the
#: rule that fired, and never what the refusal stopped itself from looking at.
#: The deny-list wording is the one the tree already emits, because the same
#: wrong folder asks for **one** sentence wherever it is asked about.
EMPTY_REFUSAL = "Working location must not be empty"


def _not_absolute_refusal(raw: str) -> str:
    return f"Working location must be an absolute path: {raw}"


def _not_a_directory_refusal(raw: str) -> str:
    return f"Working location is not an existing directory: {raw}"


def _deny_list_refusal(denied: str) -> str:
    return f"Working location is on the deny-list: {denied}"


def resolve(raw: str | None) -> tuple[Workspace | None, str | None]:
    """``(Workspace, None)`` for a folder a request may work on, else ``(None, sentence)``.

    Four questions, in this order, each with its own sentence: is anything named
    at all, is it **absolute** once ``~`` is expanded (a relative name would mean
    a folder chosen by the server's working directory), does it name an existing
    **directory**, and is it on the restricted-roots deny-list — the same list the
    tree refuses by, so a folder cannot be admitted as a workspace and then
    refused as a tree root.

    Answers a **sentence**, never a status: the route decides what the refusal
    costs, and a caller that got one must not also try a folder of its own.
    """
    text = (raw or "").strip()
    if not text:
        return None, EMPTY_REFUSAL
    expanded = os.path.expanduser(text)
    if not os.path.isabs(expanded):
        return None, _not_absolute_refusal(text)
    root = canonical(text)
    if not os.path.isdir(root):
        return None, _not_a_directory_refusal(text)
    denied = _restricted_refusal(root)
    if denied is not None:
        return None, denied
    return Workspace(root), None


def _restricted_refusal(root: str) -> str | None:
    """The deny-list sentence for ``root``, or ``None`` when it is not denied.

    The entries are realpaths, containment is the shared component-wise rule, and
    the **case** answer comes from the probe of the workspace being admitted — one
    answer per running configuration, and no probe of a folder this call has just
    decided it may not open (``editorfs.policy._is_within`` records that choice).
    Asked only when the list has entries, so a hub without a deny-list costs no
    disk question.
    """
    # Lazy, both: each of these modules imports *this* one, so a module-level
    # import here would be a cycle.
    from src.core.editorfs import fscase
    from src.core.editorfs.policy import _is_within
    from src.core.lsphub.discovery import restricted_lsp_roots

    entries = restricted_lsp_roots()
    fold = fscase.case_folded(root) if entries else False
    for denied in entries:
        if _is_within(os.path.realpath(denied), root, fold=fold):
            return _deny_list_refusal(denied)
    return None


# --- the folder picker's one level ------------------------------------------------


def _is_hidden(name: str) -> bool:
    """Housekeeping only: dot-folders are not offered, as the tree hides them."""
    return name.startswith(".")


def _restricted_child_refusal(child: str) -> str | None:
    """The deny-list refusal for a browsed candidate ``child``, else ``None``.

    Same list, same containment rule and same fold answer as
    :func:`_restricted_refusal`; the only difference is that a denied child is
    *omitted* from a listing instead of turning into a route sentence.
    """
    from src.core.editorfs import fscase
    from src.core.editorfs.policy import _is_within
    from src.core.lsphub.discovery import restricted_lsp_roots

    entries = restricted_lsp_roots()
    fold = fscase.case_folded(child) if entries else False
    for denied in entries:
        if _is_within(os.path.realpath(denied), child, fold=fold):
            return _deny_list_refusal(denied)
    return None


def _has_visible_subfolders(path: str) -> bool:
    """One ``any()`` over the listing's own filters — never a deeper walk."""
    try:
        with os.scandir(path) as scan:
            return any(
                not _is_hidden(entry.name)
                and entry.is_dir()
                and _restricted_child_refusal(os.path.join(path, entry.name)) is None
                for entry in scan
            )
    except OSError:
        return False


def list_subfolders(raw: str) -> tuple[dict[str, Any] | None, str | None]:
    """``({"folder", "parent", "folders", "empty"}, None)`` for one browsable level.

    The picker's one request per view: the **immediate sub-folders** of an
    absolute folder, one level only, never a tree. Folders only — a folder picker
    has no files to offer — and dot-folders are pruned the way the Editor tree
    hides them. Each entry carries ``name``, ``path`` (absolute, what the client
    opens next) and ``children`` ("opening it will show something"), and
    ``parent`` is the folder above, and the drive top's own.

    **Reads only**: a folder someone only meant to look at is left exactly as it
    was — no reserved folder is seeded, nothing is written anywhere. Symlinked
    directories are listed and their ``path`` resolves where they land, so the
    client may walk one; the picker, unlike the Editor tree, may legitimately
    leave the workspace.

    The restricted-path rules apply **at the browse step**: a folder under a
    restricted path is refused on entry, and a child under one is not offered.
    Workspace eligibility beyond that (empty, absolute, a directory) stays
    :func:`resolve`'s answer, asked at Apply — this read does not decide it.

    ``(None, sentence)`` for a name that is not absolute, or names a file, or is
    not there, or is refused by the deny-list.
    """
    text = (raw or "").strip()
    if not text:
        return None, EMPTY_REFUSAL
    expanded = os.path.expanduser(text)
    if not os.path.isabs(expanded):
        return None, f"Folder must be an absolute path: {text}"
    root = canonical(text)
    if os.path.isfile(root):
        return None, f"Path is a file, not a directory: {text}"
    if not os.path.isdir(root):
        return None, f"Directory does not exist: {text}"
    denied = _restricted_refusal(root)
    if denied is not None:
        return None, denied

    folders: list[dict[str, Any]] = []
    try:
        with os.scandir(root) as scan:
            for scan_entry in scan:
                if _is_hidden(scan_entry.name):
                    continue
                try:
                    # Follow links: the picker may legitimately leave the
                    # workspace, so a link is listed where it lands.
                    is_dir = scan_entry.is_dir()
                except OSError:
                    continue
                if not is_dir:
                    continue
                child = os.path.join(root, scan_entry.name)
                if _restricted_child_refusal(child) is not None:
                    continue
                folders.append(
                    {
                        "name": scan_entry.name,
                        "path": child,
                        "children": _has_visible_subfolders(child),
                    }
                )
    except OSError as exc:
        return None, f"Directory cannot be read: {exc}"

    folders.sort(key=lambda entry: (entry["name"].lower(), entry["name"]))
    parent = os.path.dirname(root)
    return {
        "folder": root,
        # The drive top answers itself as its parent, so a client's walk-up
        # loop has a fixed point instead of climbing off the end.
        "parent": parent or root,
        "folders": folders,
        "empty": not folders,
    }, None


def create_subfolder(raw: str, name: str) -> tuple[dict[str, Any] | None, str | None]:
    """``({"folder"}, None)`` after one new sub-folder lands, else ``(None, sentence)``.

    The picker's **Create folder** half: a single-level ``mkdir`` inside one
    browsed absolute folder. The same rules the browse step answers by — the
    parent must be absolute, existing and not denied — plus the name's own:

    * one plain name only: no separator, nothing hidden, nothing blank;
    * **never overwrite**: an occupied name — a folder, a file, or a dangling
      link — is refused before the disk is touched, and the race is closed by
      ``os.mkdir`` itself, so two creators of one name cannot clobber.
    """
    parent_payload, refusal = list_subfolders(raw)
    if parent_payload is None:
        return None, refusal
    parent = parent_payload["folder"]

    text = (name or "").strip()
    if not text or text in (os.sep, "/") or os.sep in text or (os.altsep and os.altsep in text):
        return None, f"Folder name must be a single name, not a path: {name}"
    if _is_hidden(text):
        return None, f"Folder name must not start with a dot: {name}"

    target = os.path.join(parent, text)
    try:
        os.mkdir(target)
    except FileExistsError:
        return None, f"Folder already exists: {text}"
    except OSError as exc:
        return None, f"Folder cannot be created: {exc}"
    return {"folder": target}, None
