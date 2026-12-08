"""Which workspace files git considers *unstaged*, and the two sides of a diff.

Entry points for the Editor tab's navigator:

* :func:`git_status` — the changed paths of the working location
  (``GET /api/fs/status``), so a tree row can say "this file changed outside
  the app";
* :func:`file_diff` — the committed side and the on-disk side of one file
  (``GET /api/fs/diff``), for a diff tab;

* :func:`session_files` — the same changed set sorted new-then-modified
  (``GET /api/fs/session-files``), for the session's own file list.

A third read-only query answers a different surface: :func:`ignored_paths` — the
paths the workspace's ignore rules exclude, which the workspace search refuses to
open or descend (see :mod:`editorfs.search`). It lives here because it is a git
question and this module owns the one way this package asks git anything; a
search matching ignore patterns itself would be a second answer about the same
path, which is what one-verdict policy exists to prevent.

All three are **read-only git queries**: nothing here stages, commits or checks
out anything. The package's one writer is :func:`editorfs.files.write_file`, and
a git query is not a route to it.

Four rules the endpoints share:

* **the same gate as the tree.** Every requested path goes through
  :func:`~editorfs.policy.resolve_in_workspace`, and every path *git* reported is
  re-filtered with the tree's one omission rule — a path whose verdict is
  ``hidden``. Otherwise a status list would be a way to learn that a hidden path
  holds a modified file the tree refuses to show. The consequence worth knowing:
  an ``ro`` folder's dirty files **do** get their rows, because they are visible
  in the tree — the marker and the row appear or disappear together.
* **one definition of "unstaged"**: the *worktree* column of ``porcelain v1``
  is not clean. A tracked file modified, deleted, type-changed or unmerged, and
  an untracked file, are listed. A change that lives only in the index
  (``git add`` and nothing since) is not.
* **paths are workspace-relative**, like every other Editor payload. ``git``
  always reports repository-toplevel-relative names, so ``--show-prefix`` maps
  them back and the pathspec (``-- .``) keeps the query inside the browsable
  subtree. When the working location is a subdirectory of a checkout, the rest
  of that repo is simply not listed and ``atToplevel: false`` says why the list
  can look short.
* **a location with no repository is not an error**: ``repo: false`` and an
  empty list, so the navigator draws no markers and offers no "View diff…"
  item. A *broken* git run (no binary, a timeout, a corrupt repo) answers 504
  instead — a marker is decoration the front end may ignore, but it must never
  be handed "nothing changed" as a lie.

The exception to that last rule is :func:`ignored_paths`, which answers ``None``
where the two routes above would raise: for a search, "git cannot tell me what is
ignored" is not a refusal, it is the absence of a second filter. The policy
verdict still bounds the scan either way, so a broken index can neither reach a
hidden path nor hide a visible one — it only costs the search its pruning of
caches and build output.
"""

import os
import subprocess
from typing import Any

from src.core.messages import Refusal

from . import constants
from .constants import policy_shared as shared
from .files import language_for, read_file
from .policy import WorkspacePathError, resolve_in_workspace, workspace_root
from .policy_modes import mode_for


def _git(args: list[str], cwd: str) -> subprocess.CompletedProcess:
    """Run one git command in ``cwd``, capturing bytes; a non-zero exit is the
    caller's to interpret, so this never raises for one.

    ``GIT_OPTIONAL_LOCKS=0`` stops ``status`` from refreshing the index on disk:
    this surface *reports* the working tree, it does not tidy it. Every caller
    that parses paths passes ``-z``, which keeps names byte-exact — a name with a
    space, a quote or a newline then needs no unquoting.
    """
    env = dict(os.environ)
    env["GIT_OPTIONAL_LOCKS"] = "0"
    try:
        return subprocess.run(
            ["git", *args],
            cwd=cwd,
            env=env,
            capture_output=True,
            timeout=constants.GIT_COMMAND_TIMEOUT,
        )
    except FileNotFoundError as exc:  # no git on this machine
        raise WorkspacePathError(
            504, Refusal("editor.git.unavailable", {})
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise WorkspacePathError(
            504,
            Refusal(
                "editor.git.timed_out",
                {"seconds": constants.GIT_COMMAND_TIMEOUT},
            ),
        ) from exc


def _stderr(proc: subprocess.CompletedProcess) -> str:
    return proc.stderr.decode("utf-8", "replace").strip()


def repo_info() -> dict[str, str] | None:
    """``{root, prefix}`` for the repository holding the workspace, else None.

    ``prefix`` is the workspace's own path *inside* the repository ("" at the
    toplevel): the map between git's toplevel-relative names and the
    workspace-relative names every Editor payload uses. None means "not a
    working tree" — the silent answer, not an error.
    """
    proc = _git(
        ["rev-parse", "--show-toplevel", "--show-prefix", "--is-inside-work-tree"],
        workspace_root(),
    )
    if proc.returncode != 0:
        return None
    lines = proc.stdout.decode("utf-8", "replace").splitlines()
    if len(lines) < 3 or lines[2].strip() != "true":
        return None  # inside a .git dir, or a bare repo: no worktree to mark
    # ``realpath``, not git's own spelling: every absolute path this app reports
    # is resolved, and git hands back the text of the environment it ran in — on
    # Windows the drive letter can come back in either case. What reaches a
    # payload is canonical.
    return {
        "root": os.path.realpath(lines[0].strip()),
        "prefix": lines[1].strip().strip("/"),
    }


def _to_workspace_rel(path: str, prefix: str) -> str | None:
    """Repository-relative -> workspace-relative, or None when it is outside."""
    normalised = path.replace(os.sep, "/").lstrip("/")
    if prefix:
        if not normalised.startswith(f"{prefix}/"):
            return None
        normalised = normalised[len(prefix) + 1 :]
    return normalised or None


def _displayable(rel: str) -> bool:
    """True when ``rel`` may appear in a payload the navigator renders.

    The tree's one omission rule, applied to a path *git* chose, on the same
    workspace-relative form the listing asks: without it a status list would name
    files the tree deliberately prunes, which is the leak the policy exists to
    prevent. Read-only paths are *not* omitted — they are browsable, and their
    changed rows are the pairing the navigator depends on.
    """
    return mode_for(rel).mode != shared.HIDDEN


def _records(raw: bytes) -> list[str]:
    """Split a ``-z`` field list into text.

    ``surrogateescape`` is what ``os.fsdecode`` uses, so a name that is not
    valid UTF-8 survives the round trip unchanged — it has to, because the same
    text goes back into a pathspec and into ``resolve_in_workspace`` for the
    diff of that very file.
    """
    return [
        chunk.decode("utf-8", "surrogateescape")
        for chunk in raw.split(b"\0")
        if chunk
    ]


def ignored_paths(scope: str = "") -> set[str] | None:
    """The workspace-relative names ``.gitignore`` excludes inside ``scope``.

    Asked as ``git status --ignored=matching``, which is the one question "what
    do this repository's ignore rules exclude?" answered by the program that owns
    the answer — including its ``.git/info/exclude``, its ``core.excludesFile``,
    the nested ``.gitignore`` files at any depth, and the negation rules
    (``!pattern``) that re-admit a name inside an ignored folder.

    Three properties of that answer are why the search uses it instead of
    matching patterns itself:

    * **a rule that matches a directory** (``build/``, ``logs/``) **arrives as
      that one name, collapsed** — the whole subtree is not enumerated. That is
      the shape a *prune* wants;
    * **a tracked file matching an ignore pattern is not reported**, because git
      does not ignore it — the checked-in side of a ``.gitignore`` mistake stays
      searchable;
    * **a rule that matches files, not folders, arrives as the files**
      (``*.pyc`` gives ``src/__pycache__/m.pyc``, and the folder above it is not
      named), which is why the caller checks a path *and its ancestors* against
      one set instead of preferring one shape.

    The names are repository-relative, so they go through the same
    ``--show-prefix`` mapping every other answer here uses.

    ``None`` is the answer when git cannot be asked (no repository here, no git
    binary, a timeout, a broken index): the *absence of a filter*, not an error
    and not an empty set. A search's scope is already bounded by the workspace
    policy, so this costs it pruning of caches and build output and nothing else.
    """
    try:
        repo = repo_info()
        if repo is None:
            return None
        proc = _git(
            [
                "status",
                "--porcelain=v1",
                "-z",
                "--ignored=matching",
                "--untracked-files=normal",
                "--",
                "." if not scope else f":(literal){scope}",
            ],
            workspace_root(),
        )
    except WorkspacePathError:
        # No git binary, or a git that timed out: the same *absence of a filter*
        # as a folder that is not a repository. The status route answers 504 for
        # these because a missing marker would be a lie; a search has nothing to
        # lie about — it falls back to scanning what the policy allows.
        return None
    if proc.returncode != 0:
        return None

    names: set[str] = set()
    for record in _records(proc.stdout):
        # ``!!`` is the ignored column pair; anything else in this output is a
        # change, and this question is about the rules, not about the work tree.
        if record[:2] != "!!" or len(record) < 4:
            continue
        rel = _to_workspace_rel(record[3:], repo["prefix"])
        if rel:
            # A collapsed folder arrives with a trailing ``/``; the name itself
            # is what the walk prunes on.
            names.add(rel.rstrip("/"))
    return names


def classify(index_code: str, worktree_code: str) -> tuple[str, bool]:
    """``(kind, comparable)`` for one porcelain status pair.

    ``comparable`` answers "is there a committed side to diff against?" — false
    for an untracked file and for one that is new since the last commit (its
    index column is ``A``). That is exactly what lets the UI mark such a file
    without offering a diff against nothing.
    """
    if index_code == "?" and worktree_code == "?":
        return "untracked", False
    if "U" in (index_code, worktree_code):
        return "conflict", True
    if worktree_code == "D":
        return "deleted", True
    if index_code == "A":
        return "added", False
    if index_code in ("R", "C"):
        return "renamed", True
    return "modified", True


def _status_records(workspace: str, scope: str) -> list[list[str]]:
    """The parsed ``porcelain v1 -z`` records for one scope.

    Each record is ``[index_code, worktree_code, path, old_path_or_empty]``;
    the fourth field only exists for a rename/copy, whose old path arrives in
    the *next* ``-z`` field. ``-M`` is what makes a worktree rename visible at
    all — without it, a moved tracked file is a delete plus an untracked add,
    which would both hide the rename and claim the new name has no baseline.
    """
    proc = _git(
        [
            "status",
            "--porcelain=v1",
            "-z",
            "-M",
            "--untracked-files=all",
            "--",
            scope,
        ],
        workspace,
    )
    if proc.returncode != 0:
        raise WorkspacePathError(
            504,
            Refusal(
                "editor.git.status_failed",
                {"error": _stderr(proc) or f"exit {proc.returncode}"},
            ),
        )
    chunks = _records(proc.stdout)
    records: list[list[str]] = []
    index = 0
    while index < len(chunks):
        record = chunks[index]
        index += 1
        old_path = ""
        # The rename's source only follows a rename record; anything else is a
        # real path and must not be swallowed as its partner.
        if record[:1] in ("R", "C") and index < len(chunks):
            old_path = chunks[index]
            index += 1
        if len(record) < 4 or record[3:] == "":
            continue
        records.append([record[0], record[1], record[3:], old_path])
    return records


def git_status() -> dict[str, Any]:
    """The unstaged files of the working location, workspace-relative."""
    repo = repo_info()
    if repo is None:
        return {
            "repo": False,
            "root": None,
            "atToplevel": True,
            "entries": [],
            "truncated": False,
        }

    workspace = workspace_root()
    entries: list[dict[str, Any]] = []
    truncated = False
    for index_code, worktree_code, path, old_path in _status_records(workspace, "."):
        if worktree_code == " ":
            # The worktree matches the index: whatever changed is staged, and
            # "staged" is not "unstaged".
            continue
        rel = _to_workspace_rel(path, repo["prefix"])
        if rel is None or not _displayable(rel):
            continue
        kind, comparable = classify(index_code, worktree_code)
        if len(entries) >= constants.MAX_STATUS_ENTRIES:
            truncated = True
            break
        entry: dict[str, Any] = {"path": rel, "kind": kind, "comparable": comparable}
        old_rel = _to_workspace_rel(old_path, repo["prefix"]) if old_path else None
        if old_rel:
            entry["oldPath"] = old_rel
        entries.append(entry)

    return {
        "repo": True,
        "root": repo["root"],
        "atToplevel": repo["prefix"] == "",
        "entries": entries,
        "truncated": truncated,
    }


#: The two git kinds that answer "this file has no committed side": what the
#: session list calls *new*.
NEW_KINDS = frozenset({"untracked", "added"})


def session_files() -> dict[str, Any]:
    """The same unstaged set, sorted **new first**: the running session's files.

    ``git_status`` answers for the tree's markers, whose order is git's and whose
    kinds include a deletion and a conflict; this surface draws one line per file
    with two bullets, so it asks the same question and sorts by what the bullet
    says — a new file first, then a modified one, each group alphabetical.

    Both lists are built from **one** :func:`git_status` call, so the count on the
    control and the rows behind it cannot come from two answers, and the policy
    gate, the workspace-relative names and the repository rules are the ones the
    tree already depends on.
    """
    status = git_status()
    entries = status["entries"]
    new = [entry for entry in entries if entry["kind"] in NEW_KINDS]
    modified = [entry for entry in entries if entry["kind"] not in NEW_KINDS]
    return {
        "repo": status["repo"],
        "atToplevel": status["atToplevel"],
        "truncated": status["truncated"],
        "new": sorted(new, key=lambda entry: entry["path"]),
        "modified": sorted(modified, key=lambda entry: entry["path"]),
    }


def _head_blob(workspace: str, *repo_paths: str) -> tuple[str | None, bool]:
    """``(text_or_None, binary)`` for the first of ``repo_paths`` in ``HEAD``.

    ``(None, False)`` means no committed side exists at all — the empty left
    half of a file that is new since the last commit. The paths are tried in
    order so a rename can fall back to the name the blob is stored under (the
    worktree copy has moved, the blob has not).

    A NUL in the leading window, or bytes that are not UTF-8, answer
    ``("", True)``: the *same* binary answer the file endpoint gives, decided
    by the *same* sniff window. The blob side is checked here because its own
    bytes only exist on this path.
    """
    for repo_path in repo_paths:
        proc = _git(["show", f"HEAD:{repo_path}"], workspace)
        if proc.returncode != 0:
            continue
        raw = proc.stdout
        if b"\0" in raw[: constants.BINARY_SNIFF_BYTES]:
            return "", True
        try:
            # Stricter than the file reader's decode on purpose: a blob arrives
            # whole, so there is no cut-mid-character tail to forgive and an
            # undecodable byte simply means this pane cannot diff it.
            return raw.decode("utf-8"), False
        except UnicodeDecodeError:
            return "", True
    return None, False


def _status_one(workspace: str, repo_path: str) -> tuple[str, str | None]:
    """``(kind, oldPath)`` for one repository-relative path, asked of git.

    The diff endpoint does not trust the marker the click came from — the tree
    may show a status from before a commit or a ``git checkout`` — so the
    answer's ``status`` is what git thinks *now*.

    The query is the whole work tree, the same one ``git_status`` runs, and the
    path is then matched in Python. Naming the file in the pathspec instead
    would be both less safe (a name that looks like a glob would have to be
    escaped with ``:(literal)``) and **less correct**: rename detection pairs a
    path with its source, so a query scoped to one path reports a rename as a
    plain add and the file would wrongly look like it has no committed side.
    """
    for index_code, worktree_code, path, old_path in _status_records(workspace, "."):
        if path != repo_path:
            continue
        kind, _ = classify(index_code, worktree_code)
        return kind, old_path or None
    # Unchanged since HEAD: the empty diff, honestly reported. The UI only
    # offers the item for a marked file, so this is a refresh race, not the norm.
    return "clean", None


def file_diff(rel: str) -> dict[str, Any]:
    """The payload of ``GET /api/fs/diff``: the two sides of one file.

    ``original`` is the file **as of ``HEAD``** and ``modified`` the file on
    disk, so the answer is "what has changed since the last commit" — which also
    covers a file that was staged and then edited again. Returning the two sides
    rather than a patch is what lets the editor compute and render the diff
    itself instead of the app parsing a patch into a widget. A file not in
    ``HEAD`` (added, untracked) gets an empty left side, and the UI does not
    offer the item for one at all.
    """
    normalised, _resolved = resolve_in_workspace(rel)
    repo = repo_info()
    if repo is None:
        raise WorkspacePathError(
            504, Refusal("editor.git.not_a_repository", {})
        )

    prefix = repo["prefix"]
    repo_path = f"{prefix}/{normalised}" if prefix else normalised
    kind, old_path = _status_one(workspace_root(), repo_path)
    old_repo_path = old_path.replace(os.sep, "/") if old_path else None

    payload: dict[str, Any] = {
        "path": normalised,
        "language": language_for(normalised.rsplit("/", 1)[-1]),
        "status": kind,
        "baseline": "head",
        "repoRoot": repo["root"],
        "atToplevel": prefix == "",
        "binary": False,
        "truncated": False,
    }
    if old_repo_path:
        payload["renamedFrom"] = _to_workspace_rel(old_repo_path, prefix) or old_repo_path

    # The disk side first: the *same* reader as the file endpoint, so the size
    # cap, the binary sniff and the policy answer for a diff exactly as they do
    # for a buffer.
    if kind == "deleted":
        # Deleted in the worktree: there is no disk side and ``read_file``
        # would answer 404. The empty right half *is* the answer.
        current_text, truncated = "", False
    else:
        current = read_file(normalised)
        if current.get("binary"):
            payload["binary"] = True
            return payload  # no sides at all, exactly as the file endpoint
        current_text = current.get("text", "")
        truncated = bool(current.get("truncated"))
        if truncated:
            payload["truncatedAt"] = current.get("truncatedAt")

    # The old name second: a rename has moved the worktree copy, but the blob
    # is still stored under the name HEAD knows it by.
    candidates = (repo_path, old_repo_path) if old_repo_path else (repo_path,)
    original, original_binary = _head_blob(workspace_root(), *candidates)
    if original_binary:
        payload["binary"] = True
        return payload

    payload["original"] = original or ""
    payload["modified"] = current_text
    payload["truncated"] = truncated
    return payload
