"""The file-level half of the Editor tab's surface: reading, stat'ing, saving.

* :func:`read_file` — one file's whole text (``GET /api/fs/file``), with the size
  cap, the binary sniff and the language guess;
* :func:`read_image_file` — one workspace file's raw **bytes** for display
  (``GET /api/fs/raw``), web image formats only and under its own 10 MB cap;
* :func:`stat_paths` — the cheap ``mtime``/``size`` probe the client polls for
  its open buffers, instead of a watcher or a whole-tree poll;
* :func:`write_file` — one whole buffer back to disk: the write gate, the
  ``mtime`` guard, a pre-save backup and an atomic replace. It is browser-only —
  no connector or LSP tool reaches it — and the only code here that opens a file
  for writing.

Creates, renames and deletes are not here: those operations on *paths* live in
:mod:`editorfs.mutate`, on the same gate.
"""

import contextlib
import hashlib
import logging
import os
import re
import shutil
import tempfile
import time
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path
from typing import Any

from src.core.messages import Refusal

from . import constants
from .policy import (
    WorkspacePathError,
    _render,
    missing_path_error,
    normalise_rel,
    resolve_in_workspace,
    resolve_save_target,
)

logger = logging.getLogger("nojae.editor")


class WorkspaceSaveConflict(WorkspacePathError):
    """The 409 a stale ``mtime`` token answers — carrying both numbers.

    :attr:`detail_object` is what the route puts on the wire: the client has to
    *act* on a conflict (reload, or overwrite on purpose), not read about it.
    """

    def __init__(self, path: str, disk_mtime: float, buffer_mtime: float) -> None:
        params = {
            "path": path,
            "disk": disk_mtime,
            "buffer": buffer_mtime,
        }
        super().__init__(409, Refusal("editor.save_conflict", params))
        self.detail_object: dict[str, Any] = {
            "reason": "stale",
            "path": path,
            "diskMtime": disk_mtime,
            "bufferMtime": buffer_mtime,
            "detail": _render("editor.save_conflict", params),
        }


# Extension -> editor language id, computed server-side so the tree, the read
# endpoint and the browser cannot disagree about what a file *is*: the editor keys
# its grammar on exactly these ids. An unknown extension, or a dotfile such as
# ``.gitignore``, is ``plaintext`` — never a guess.
LANGUAGE_BY_EXTENSION: dict[str, str] = {
    ".py": "python",
    ".pyi": "python",
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".jsx": "javascript",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".vue": "vue",
    ".json": "json",
    ".jsonc": "json",
    ".md": "markdown",
    ".html": "html",
    ".css": "css",
    ".scss": "scss",
    ".toml": "toml",
    ".yaml": "yaml",
    ".yml": "yaml",
    ".sh": "shell",
    ".rs": "rust",
}


def language_for(name: str) -> str:
    """The editor language id for one file name (``plaintext`` when unknown)."""
    lower = name.lower()
    index = lower.rfind(".")
    # index 0 is a dotfile and -1 a name with no dot: neither has an extension.
    if index <= 0:
        return "plaintext"
    return LANGUAGE_BY_EXTENSION.get(lower[index:], "plaintext")


def read_file(rel: str) -> dict[str, Any]:
    """The payload of ``GET /api/fs/file`` for one workspace-relative path.

    * the same gate as the tree (:func:`policy.resolve_in_workspace`), so a path
      the tree would not have listed answers **404** — an observation of a hidden
      name is indistinguishable from absence. A read-only name reads normally:
      ``ro`` constrains what changes, not what is seen;
    * past ``constants.MAX_EDITOR_BYTES``: 413 naming the size, before any bytes
      are read — a browser tab is as little use for a giant file as the context
      window is;
    * a NUL in the first ``BINARY_SNIFF_BYTES``, or bytes that are not valid
      UTF-8: ``binary: true`` and **no ``text`` key** — an answer, not an error,
      so the pane can say "binary file, 2.1 MB" instead of garbage;
    * ``truncated`` plus the byte offset when a read ran past the cap (the file
      grew between the stat and the read): a partial is never presented as a
      whole;
    * the text is the file's exact characters, CRLF included. Line endings are
      the editor's concern, never something the server silently rewrites.
    """
    normalised, resolved = resolve_in_workspace(rel)
    try:
        stat = os.stat(resolved)
    except OSError:
        raise WorkspacePathError(
            404, Refusal("editor.path_does_not_exist", {"path": normalised or rel}),
        ) from None
    mode = stat.st_mode & 0o170000
    if mode == 0o040000:  # S_ISDIR
        raise WorkspacePathError(400, Refusal("editor.path_is_a_directory", {"path": normalised}))
    if mode != 0o100000:  # S_ISREG — fifos, sockets, devices are not buffers
        raise WorkspacePathError(
            400, Refusal("editor.path_not_a_regular_file", {"path": normalised}),
        )

    size = stat.st_size
    cap = constants.MAX_EDITOR_BYTES
    if size > cap:
        raise WorkspacePathError(413, Refusal("editor.file_cap", {"size": size, "cap": cap}))

    try:
        with open(resolved, "rb") as handle:
            # cap + 1: that extra byte makes a read which ran past the cap
            # detectable rather than silently short.
            raw = handle.read(cap + 1)
    except OSError as exc:
        raise WorkspacePathError(
            404, Refusal("editor.file_unreadable", {"error": str(exc)}),
        ) from exc

    truncated = len(raw) > cap
    if truncated:
        raw = raw[:cap]
        # The stat said the file fit; the bytes say it grew while we read it. Ask
        # again so ``size`` is not stale, keeping the lower bound we proved
        # (cap + 1 bytes) if the file is gone now.
        try:
            size = max(size, len(raw) + 1, os.stat(resolved).st_size)
        except OSError:
            size = max(size, cap + 1)

    # Key the language on the name as it was asked for rather than the realpath's
    # basename: the guess stays about the row the user clicked, and the payload
    # names no other file on disk. ("" is impossible — the root answered 400.)
    name = normalised.rsplit("/", 1)[-1]

    # A NUL anywhere in the leading window: a NUL decodes fine as UTF-8, so the
    # decode below cannot be the only test — and the window is why the constant
    # exists (a real text file may hold a stray NUL far in; a binary one leads
    # with one).
    binary_sniff = b"\0" in raw[: constants.BINARY_SNIFF_BYTES]

    payload: dict[str, Any] = {
        "path": normalised,
        "size": size,
        "mtime": stat.st_mtime,
        "language": language_for(name),
        "binary": False,
        "truncated": truncated,
        "encoding": "utf-8",
    }
    if truncated:
        payload["truncatedAt"] = cap

    text = None if binary_sniff else _decode_utf8(raw, truncated=truncated)
    if text is None:
        payload["binary"] = True
        return payload  # no "text" key at all: the pane must not render garbage
    payload["text"] = text
    return payload


#: Extension -> image content type, the formats the byte route serves. SVG is
#: an image, not content: it travels under an ``image/`` type from this route
#: alone, so it can never be mistaken for document HTML here.
IMAGE_CONTENT_TYPES: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp",
    ".ico": "image/x-icon",
    ".avif": "image/avif",
}


def read_image_file(rel: str) -> tuple[bytes, str]:
    """One workspace image's bytes, for ``GET /api/fs/raw``.

    * the same gate as every other read (:func:`policy.resolve_in_workspace`):
      a path with ``..`` is refused, and a hidden or absent path answers
      **404**, indistinguishable from a plain absence;
    * only regular files (a directory or a device answers 400), and only the
      extensions of :data:`IMAGE_CONTENT_TYPES` — a ``.md`` or unknown name is
      refused whatever its bytes look like;
    * past ``constants.MAX_IMAGE_BYTES``: 413 naming the size, before the
      bytes are read — an image-specific cap of its own, not the editor's
      text cap.

    Returns ``(bytes, content_type)``.
    """
    normalised, resolved = resolve_in_workspace(rel)
    extension = normalised[normalised.rfind("."):] if "." in normalised else ""
    content_type = IMAGE_CONTENT_TYPES.get(extension.lower())
    if content_type is None:
        raise WorkspacePathError(
            400, Refusal("editor.image_extension", {"path": normalised or rel}),
        )
    try:
        stat = os.stat(resolved)
    except OSError:
        raise missing_path_error(normalised or rel) from None
    mode = stat.st_mode & 0o170000
    if mode == 0o040000:  # S_ISDIR
        raise WorkspacePathError(400, Refusal("editor.path_is_a_directory", {"path": normalised}))
    if mode != 0o100000:  # S_ISREG — fifos, sockets, devices are not images
        raise WorkspacePathError(
            400, Refusal("editor.path_not_a_regular_file", {"path": normalised}),
        )

    cap = constants.MAX_IMAGE_BYTES
    if stat.st_size > cap:
        raise WorkspacePathError(
            413, Refusal("editor.image_cap", {"size": stat.st_size, "cap": cap}),
        )

    try:
        with open(resolved, "rb") as handle:
            raw = handle.read()
    except OSError as exc:
        raise WorkspacePathError(
            404, Refusal("editor.file_unreadable", {"error": str(exc)}),
        ) from exc
    return raw, content_type


def _decode_utf8(raw: bytes, *, truncated: bool) -> str | None:
    """Strict UTF-8 decode of the bytes, or None when they are not text.

    ``truncated`` only matters at the tail: a read cut mid-character would make an
    ordinary UTF-8 file look binary, so the incomplete sequence is dropped instead
    — ``truncated: true`` already says the rest is missing.
    """
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        if not truncated:
            return None
        if exc.start >= len(raw) - 4 and exc.end >= len(raw):
            try:
                return raw[:exc.start].decode("utf-8")
            except UnicodeDecodeError:
                return None
        return None


def stat_paths(paths: Iterable[str]) -> list[dict[str, Any]]:
    """``mtime``/``size``/``exists`` for each exact workspace-relative path.

    An absent path answers ``exists: false`` — that is the answer the freshness
    probe needs (the model deleted an open buffer's file), not an error. A path
    the policy **hides** answers the same, because a probe only *looks* and an
    observation of a hidden name has to be indistinguishable from absence; a
    listing that pruned the name never hands it to the pane in the first place.

    What still raises :class:`WorkspacePathError` (422) is a **lock**: a path
    outside the working location, or a working location the app itself refuses.
    That is a refusal about the request rather than an answer about a file, so it
    travels for the whole batch instead of becoming a list of absences.
    """
    results: list[dict[str, Any]] = []
    for raw in paths:
        try:
            normalised, resolved = resolve_in_workspace(raw)
        except WorkspacePathError as exc:
            if exc.status_code != 404:
                raise  # a lock, not a hidden name
            results.append(
                {"path": normalise_rel(raw), "exists": False, "mtime": None,
                 "size": None, "dir": False}
            )
            continue
        try:
            stat = os.stat(resolved)
        except OSError:
            results.append(
                {"path": normalised, "exists": False, "mtime": None, "size": None,
                 "dir": False}
            )
            continue
        results.append(
            {
                "path": normalised,
                "exists": True,
                "mtime": stat.st_mtime,
                "size": stat.st_size,
                "dir": os.path.isdir(resolved),
            }
        )
    return results


# ---------------------------------------------------------------------------
# The guarded write: one whole buffer, back to disk.
# ---------------------------------------------------------------------------


def backup_key(resolved: Path) -> str:
    """The digest identifying *the file* a backup belongs to.

    Keyed on the resolved path rather than the spelling in the request, so the two
    mount names of one tree share a chain — the reasoning the fedit connector's
    backups use too.

    The resolved path **carries the workspace root**, which makes the chain a
    workspace's own: the folder is the installation's ``logs/editor_backups`` —
    the app's journal, deliberately not the workspace's — but
    ``<A>/src/config.py`` and ``<B>/src/config.py`` digest differently, so two
    workspaces holding one relative path never share a chain and one tab's
    ``revert`` can never offer the other's bytes.
    """
    return hashlib.sha1(str(resolved).encode("utf-8")).hexdigest()[:12]


def list_backups(resolved: Path) -> list[str]:
    """The chain of pre-save copies for one file, oldest first."""
    backup_dir = Path(constants.BACKUP_DIR)
    if not backup_dir.is_dir():
        return []
    return sorted(
        str(item) for item in backup_dir.glob(f"{backup_key(resolved)}_*.orig")
    )


def backup_for_write(resolved: Path) -> Path | None:
    """Copy the current bytes aside before they are replaced.

    Returns the backup's path, or ``None`` when there was nothing on disk to copy
    — a save never creates, so that only happens if the file vanished between the
    gate and here, which the caller must not treat as an error.
    """
    if not resolved.is_file():
        return None
    backup_dir = Path(constants.BACKUP_DIR)
    backup_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", resolved.name)[:60]
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S.%f")
    destination = backup_dir / f"{backup_key(resolved)}_{safe_name}_{stamp}.orig"
    shutil.copy2(resolved, destination)
    # ``copy2`` carries the *source's* mtime over, so a copy of a long-untouched
    # file would be born past the age limit and get swept seconds later. The
    # sweep's clock is "how long has this been recoverable", so the copy is
    # stamped with the time of the copy.
    with contextlib.suppress(OSError):
        os.utime(destination, None)
    prune_backup_chain(resolved)
    prune_old_backups()
    return destination


def prune_backup_chain(resolved: Path) -> int:
    """Keep the newest ``constants.BACKUP_KEEP`` copies of one file."""
    keep = constants.BACKUP_KEEP
    if keep <= 0:
        return 0
    chain = list_backups(resolved)
    removed = 0
    for stale in chain[:-keep] if len(chain) > keep else []:
        try:
            os.unlink(stale)
            removed += 1
        except OSError:
            continue
    return removed


def prune_old_backups(*, older_than_days: int | None = None,
                      now: float | None = None) -> int:
    """Delete every editor backup older than the retention window.

    The per-file keep above is incomplete: once a file is renamed or deleted,
    nothing collects the copies that referred to it, so age is the only signal
    that still works. Called from the write path, so it never raises — a copy that
    cannot be deleted is not worth failing a save over.
    """
    days = constants.BACKUP_PRUNE_DAYS if older_than_days is None else older_than_days
    backup_dir = Path(constants.BACKUP_DIR)
    if days <= 0 or not backup_dir.is_dir():
        return 0
    cutoff = (now if now is not None else time.time()) - days * 86400
    removed = 0
    for item in backup_dir.glob("*.orig"):
        try:
            if item.stat().st_mtime < cutoff:
                item.unlink()
                removed += 1
        except OSError:
            continue
    return removed


def fsync_dir(path: str) -> None:
    """Durability hint for a directory whose entries just changed.

    A create, a rename and an atomic replace all leave a new *entry* behind, and
    that is what has to survive a crash — so the directory gets the fsync the file
    got. Failure is not a failure: the mutation already happened.
    """
    with contextlib.suppress(OSError):
        dir_fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)


def _atomic_replace(resolved: Path, payload: bytes, *, mode: int | None) -> None:
    """``payload`` into a temp file in the target's directory, then rename over.

    Same-directory is the rule: a temp on another filesystem turns ``os.replace``
    into a copy, which is neither atomic nor cheap. Both fsyncs matter — the
    file's bytes, then the parent directory's entry, so the rename itself survives
    a crash. ``mode`` carries the target's permission bits onto the temp: a save
    must not quietly turn a ``0755`` script into ``0600``.
    """
    parent = os.path.dirname(str(resolved))
    # The handle is closed by the ``with`` below *before* the rename and the
    # cleanup unlink, and its name is needed before that block opens.
    handle = tempfile.NamedTemporaryFile(  # noqa: SIM115
        dir=parent, prefix=f".{os.path.basename(str(resolved))}.", suffix=".tmp",
        delete=False,
    )
    temp_path = handle.name
    try:
        with handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        if mode is not None:
            os.chmod(temp_path, mode)
        os.replace(temp_path, resolved)
    except BaseException:
        # Never leave the temp behind on the failure path — it holds a full
        # copy of the buffer and no one will ever look for it.
        with contextlib.suppress(OSError):
            os.unlink(temp_path)
        raise
    # The replace already happened; a missed durability hint is not a failure.
    fsync_dir(parent)


def write_file(
    rel: str, text: str, *, if_unmodified_since: float | None = None
) -> dict[str, Any]:
    """The save route's core: one whole buffer back to disk, or a refusal.

    * the write gate on the **leaf** (:func:`policy.resolve_save_target`): the
      path itself must not be hidden or read-only, and a name the policy locks
      answers 422 naming the rule and the level that wrote it. A folder's own
      rule reaches every path under it, while a later rule marking one file
      ``rw`` saves it — the carve-out the policy file is built around;
    * 404 for an absent path, 400 for a directory or anything that is not a
      regular file — a save is not how a file is created;
    * the **mtime guard**: ``if_unmodified_since`` is the token ``GET
      /api/fs/file`` handed out, and a disk mtime differing from it beyond
      ``MTIME_GUARD_EPSILON`` (a filesystem tick and a JSON float round-trip are
      not exact) answers 409 carrying **both** numbers, so the client can offer
      reload-or-overwrite without parsing prose. An absent token means "no
      expectation" and skips the guard; that is a client bug, logged rather than
      punished;
    * a file we never fully read is never written back: disk over
      ``MAX_EDITOR_BYTES`` → 413, whatever the buffer claims. The read route
      refused to load it, so nothing here has the right to replace it, and the
      payload is capped by the same number before a byte is written;
    * backup, then an atomic replace (see :func:`_atomic_replace`);
    * the payload answers the **re-stat'ed** ``size``/``mtime``, so the caller's
      next token is the server's truth and not a guess.

    Bytes go in exactly as they came: UTF-8, no line-ending normalisation, no BOM
    touched — the write route keeps the read route's promise of exact characters.
    """
    # The write gate on the leaf, and a 404 when the leaf is not there — save
    # never creates, and never changes a folder's listing either.
    normalised, resolved = resolve_save_target(rel)

    # One stat for the two shape checks and the size cap. A vanished file here
    # still answers the write family's 404, never an unhandled OSError.
    try:
        stat = os.stat(resolved)
    except OSError:
        raise missing_path_error(normalised or rel) from None
    mode = stat.st_mode & 0o170000
    if mode == 0o040000:  # S_ISDIR
        raise WorkspacePathError(400, Refusal("editor.path_is_a_directory", {"path": normalised}))
    if mode != 0o100000:  # S_ISREG — fifos, sockets, devices are not buffers
        raise WorkspacePathError(
            400, Refusal("editor.path_not_a_regular_file", {"path": normalised}),
        )

    if if_unmodified_since is None:
        # The client always sends the token; a save without one is the shape of
        # a bug, and logging it is how that bug stops being invisible.
        logger.warning("save of %s without an ifUnmodifiedSince token", normalised)
    elif abs(stat.st_mtime - float(if_unmodified_since)) > constants.MTIME_GUARD_EPSILON:
        # The detail is an object, not a sentence: the answer has to be acted
        # on (reload, or overwrite on purpose), not read.
        raise WorkspaceSaveConflict(normalised, stat.st_mtime, float(if_unmodified_since))

    cap = constants.MAX_EDITOR_BYTES
    if stat.st_size > cap:
        raise WorkspacePathError(
            413, Refusal("editor.file_cap", {"size": stat.st_size, "cap": cap}),
        )

    payload = text.encode("utf-8")
    if len(payload) > cap:
        raise WorkspacePathError(
            413, Refusal("editor.buffer_cap", {"size": len(payload), "cap": cap}),
        )

    backup_for_write(resolved)
    _atomic_replace(resolved, payload, mode=stat.st_mode & 0o7777)

    fresh = os.stat(resolved)
    return {
        "path": normalised,
        "size": fresh.st_size,
        "mtime": fresh.st_mtime,
        "backedUp": True,
    }
