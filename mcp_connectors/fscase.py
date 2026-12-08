"""Does this filesystem treat ``Dist`` and ``dist`` as one name?

One question, asked per **root** and answered by *trying*, never by asking which
operating system this is: a case-insensitive mount on a Linux box answers
``True`` and a volume configured case-sensitive answers ``False``, and no name
of a platform can see either of those.

It lives in ``mcp_connectors/`` because **both** surfaces ask it. The app's
verdict (:func:`editorfs.policy_modes.mode_for`) threads the answer to the
matcher as an explicit ``fold`` argument; the console connector threads the same
answer to ``path_policy`` for the paths its commands name. The matcher
(:mod:`mcp_connectors.policy_glob`) and the deny-lists
(:mod:`mcp_connectors.path_policy`) stay pure text, so the one place allowed to
touch disk for this answer is here — stdlib-only, importable by the two stdio
connector processes and by ``src`` alike.

Why the answer has to come from the filesystem at all: on NTFS a rule
``{"path": "dist", "mode": "hidden"}`` that compares exactly leaves a read of
``Dist/app.js`` matching **nothing**, and a read of ``.NOJAE\\x`` walks past the
reserved-folder check — the silently-permissive shape this module exists to
remove. Folding *unconditionally* is the mirror mistake (a workspace holding
``dist`` and ``Dist`` as two folders would have them merged for policy), so the
value travels as an explicit ``fold`` argument and this module only supplies it.

The probe is the whole file, plus its cache:

* **it writes two names and removes them again.** They are this function's own
  bytes, created and unlinked inside one call, so plain ``os.unlink`` is right
  here and the Editor's trash rule (a delete *moves* bytes) is not: there are
  none of the user's bytes to keep.
* **a root it cannot write to answers ``False``** — *fold nothing you cannot
  prove*. A wrong ``False`` is over-strict, which is the safe direction for a
  security matcher: it hides or locks what it would otherwise have let through,
  and it never opens anything.
* **the cache is keyed on the root**, for the same three reasons
  :mod:`editorfs.policy_file` spells out for its own cache, and it is forgotten
  at the **same two moments** that one is: the seeder's write and the settings
  switch (AGENTS.md: *"a switch invalidates them all at once"*).

One ordering fact keeps the probe invisible on the app side: the first question
about a root is always asked by the gate resolving the *requested* path, which
happens before any directory walk of that root starts. So the probe file is
created and removed before the ``scandir`` that lists the root, and the cached
answer is what every verdict of that walk reads — a probe name does not turn up
as a phantom entry in the listing that asked for it.

Nothing here branches on the platform: the probe *is* the answer. A test reaches
the other outcome by forcing the cached value, which keeps both branches
exercised on any runner.
"""

import contextlib
import os
import threading
import uuid

# How many roots an answer is remembered for — the same bound and argument as
# ``policy_file._CACHE_MAX_ROOTS``: this guards a long uptime, not a working
# set. Past it the cache is dropped whole, which costs a re-probe, never an
# answer.
_CACHE_MAX_ROOTS = 32

_CACHE: dict[str, bool] = {}
# One probe *in flight* per root, so a second asker waits for the first answer
# instead of opening the root again.
_PROBING: dict[str, threading.Event] = {}
_LOCK = threading.Lock()

# A waiter never blocks on a probe longer than this. macOS can stall the first
# open in a folder for as long as a privacy consent dialog is unanswered; an
# answer not delivered in time is "cannot prove", which is already ``False``.
_PROBE_WAIT_SECONDS = 1.0

# The probe file's own prefix. It is deliberately *not* the reserved folder name
# (that one is unreachable by design) and it is not policy-checked: one call
# creates and removes it, so it never reaches a listing.
_PROBE_PREFIX = ".nojae-case-probe-"


def case_folded(root: str) -> bool:
    """True when names differing only in case are **one** name under ``root``.

    The root string is used as handed in — the app passes
    :func:`editorfs.policy.workspace_root`, already a ``realpath``, and the
    console connector passes its own resolved ``ROOT_DIR`` — so two spellings of
    one folder cost one extra probe and nothing else. Never raises: a root that
    is missing, unreadable or unwritable answers ``False``.
    """
    with _LOCK:
        cached = _CACHE.get(root)
        if cached is not None:
            return cached
        flight = _PROBING.get(root)
        if flight is None:
            flight = threading.Event()
            _PROBING[root] = flight
            leader = True
        else:
            leader = False
    if not leader:
        # Another thread is already probing this root: wait for its answer
        # instead of opening the root a second time. A wait that runs out is
        # "cannot prove", the same ``False`` an unwritable root gets.
        flight.wait(_PROBE_WAIT_SECONDS)
        with _LOCK:
            cached = _CACHE.get(root)
        return cached if cached is not None else False

    try:
        answer = _probe(root)
    finally:
        with _LOCK:
            if len(_CACHE) >= _CACHE_MAX_ROOTS:
                _CACHE.clear()
            _CACHE[root] = answer
            _PROBING.pop(root, None)
        flight.set()
    return answer


def invalidate_case_cache() -> None:
    """Forget every cached answer. For tests and for a workspace switch."""
    with _LOCK:
        _CACHE.clear()


def _probe(root: str) -> bool:
    """Ask the filesystem once, leaving nothing behind either way.

    Create a cased name, ``stat`` its folded spelling, and compare by
    **identity** (``st_dev`` + ``st_ino``, which says "one file" rather than
    "two files whose metadata happens to agree"). The folded spelling is what is
    looked for because a case-insensitive filesystem that *preserves* the case
    it was given — NTFS does — still answers, while a case-sensitive one has no
    such name and the ``stat`` simply fails.
    """
    base = f"{_PROBE_PREFIX}{uuid.uuid4().hex}"
    cased = os.path.join(root, f"{base}Abc")
    folded = os.path.join(root, f"{base}aBc")

    try:
        with open(cased, "wb"):
            pass
        try:
            made = os.stat(cased)
            other = os.stat(folded)
        except OSError:
            return False
        return (made.st_dev, made.st_ino) == (other.st_dev, other.st_ino)
    except OSError:
        # A read-only mount, a root owned by someone else, a root that is not
        # there: fold nothing you cannot prove.
        return False
    finally:
        # Both spellings: on a folded filesystem they name one file, on an exact
        # one the second unlink just fails. Best-effort — a leftover probe file
        # would be a nuisance, not a policy answer.
        for name in (cased, folded):
            with contextlib.suppress(OSError):
                os.unlink(name)
