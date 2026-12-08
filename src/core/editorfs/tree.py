"""One directory level of the workspace, as the navigator needs it.

``list_dir`` is the core behind ``GET /api/fs/tree``. Deliberately *not*
recursive: the workspace may be a huge checkout, so the first paint costs one
``scandir`` and every branch below it is fetched on first expand.

What the payload promises:

* directories first, then files, each group alphabetical and case-insensitive;
* **both kinds carry ``mtime``** — for a directory that is when its immediate
  children changed, the cheap "did something appear, disappear or get renamed
  here?" predicate for an already-expanded branch. (A directory's mtime does
  *not* move when a descendant is edited, which is why the freshness probe stats
  open files directly instead of inferring from the tree.);
* ``children`` on a directory means "expanding it will show something":
  non-empty *and* not everything in it hidden — decided with one ``any()``,
  never a second full listing;
* siblings the policy marks ``hidden`` are **omitted**, not marked, so the UI
  never has to render a lock icon (or leak that the name exists);
* a ``hidden`` **directory is pruned, not walked** — one verdict on its own name
  and no ``scandir`` below it, so nothing under it is reachable at all, not even
  a path a later rule would have carved back out. A rule author who wants the
  folder browsable but most of its contents invisible writes ``ro`` on the folder
  and ``hidden`` on the children;
* a symlinked directory is listed but not followed, so the tree can never walk
  out of the workspace one hop at a time.
"""

import os
from pathlib import Path
from typing import Any

from src.core import workspace as workspace_seam
from src.core.messages import Refusal

from . import constants
from .constants import policy_shared as shared
from .policy import WorkspacePathError, resolve_in_workspace, workspace_root
from .policy_modes import mode_for


def _name_key(entry: dict[str, Any]) -> tuple[str, str]:
    """Sort key: case-insensitive, ties broken by the exact name."""
    return (entry["name"].lower(), entry["name"])


def _rel_of(parent_rel: str, name: str) -> str:
    """The normalised workspace-relative path of one child.

    The form every rule is written against, and the same string the payload
    carries in ``path`` — so the verdict and the path the browser clicks on are
    one text. Never the absolute path: a workspace of ``$HOME`` would match
    ``web/**`` by accident.
    """
    return f"{parent_rel}/{name}" if parent_rel else name


def _has_children(path: Path, rel: str) -> bool:
    """True when expanding ``path`` would show at least one entry.

    One ``any()`` over the raw ``scandir`` and the *same* filter the listing
    applies, so ``children: false`` never promises an empty branch that then lists
    something — which is why neither one gets its own copy of a rule.
    """
    try:
        with os.scandir(path) as scan:
            return any(
                mode_for(_rel_of(rel, entry.name)).mode != shared.HIDDEN
                for entry in scan
            )
    except OSError:
        # Unreadable directory: report it as a leaf rather than failing the
        # parent listing (the branch will answer 404/403 on its own request).
        return False


def list_dir(rel: str | None = None) -> dict[str, Any]:
    """The tree payload for one level of the workspace.

    ``rel`` is workspace-relative ("" is the root). Raises
    :class:`~src.core.editorfs.policy.WorkspacePathError` with 422 when the path
    escapes the workspace, 404 when it is not there **or a policy hides it** (an
    observation of a hidden path must be indistinguishable from absence), and 400
    when the caller asked for a file.
    """
    normalised, resolved = resolve_in_workspace(rel)
    if resolved.is_file():
        raise WorkspacePathError(400, Refusal("editor.path_is_a_file", {"path": rel}))
    if not resolved.is_dir():
        raise WorkspacePathError(
            404, Refusal("editor.no_such_directory", {"path": normalised or "."}),
        )

    dirs: list[dict[str, Any]] = []
    files: list[dict[str, Any]] = []
    truncated = False
    try:
        with os.scandir(resolved) as scan:
            for scan_entry in scan:
                child_rel = _rel_of(normalised, scan_entry.name)
                # A *prune*, not a filter: a hidden folder costs no second
                # ``scandir``, so nothing below it is ever reached.
                if mode_for(child_rel).mode == shared.HIDDEN:
                    continue
                child = Path(scan_entry.path)
                try:
                    stat = scan_entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                # ``is_dir(follow_symlinks=False)``: a symlink is never a
                # directory here, so the tree cannot be walked out of the
                # workspace through it.
                is_dir = scan_entry.is_dir(follow_symlinks=False)
                entry: dict[str, Any] = {
                    "name": scan_entry.name,
                    "path": child_rel,
                    "dir": is_dir,
                    "mtime": stat.st_mtime,
                }
                if is_dir:
                    entry["children"] = _has_children(child, child_rel)
                    dirs.append(entry)
                else:
                    entry["size"] = stat.st_size
                    files.append(entry)
    except OSError as exc:
        # The one wording the picker's unreadable folder shares: the same
        # wrong folder asks for **one** refusal wherever it is asked about.
        raise WorkspacePathError(
            404,
            (
                workspace_seam.BROWSE_UNREADABLE_KEY,
                {"error": str(exc)},
            ),
        ) from exc

    dirs.sort(key=_name_key)
    files.sort(key=_name_key)
    entries = dirs + files
    cap = constants.MAX_TREE_ENTRIES_PER_DIR
    if len(entries) > cap:
        entries = entries[:cap]
        truncated = True

    return {
        "path": normalised,
        "workspace": workspace_root(),
        "entries": entries,
        "truncated": truncated,
    }
