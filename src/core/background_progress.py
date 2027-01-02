"""The per-workspace progress state of the one background lot it may run.

Keyed by the **workspace** -- the entry is the lot that workspace runs, not a
field of it, and it names the specification that lot runs on. Reading is one
answer: the requested workspace's running background lot's progress, or
``None`` ("nothing running here").

Core-only: pure state behind one lock, no HTTP types. Workers and the event
loop both reach it, so every verb is a plain dict access under the lock and no
lock is held across an ``await``.
"""

import threading
from dataclasses import dataclass, field, replace
from enum import StrEnum

from src.core.workspace import canonical as _canonical_root


class LotStatus(StrEnum):
    """What a background lot's run ended (or is doing) as."""

    RUNNING = "running"
    STOPPED = "stopped"
    FAILED = "failed"
    ABORTED = "aborted"
    FINISHED = "finished"


@dataclass(frozen=True)
class Progress:
    """The snapshot one read answers with, for one workspace's background lot."""

    lot: str
    documentationId: int
    agent: str
    taskTotal: int
    currentTask: str | None
    currentTaskPosition: int | None
    status: LotStatus
    workspace: str = field(compare=False)

    def as_dict(self) -> dict[str, object]:
        """The plain-dict form the status surface reads."""
        return {
            "lot": self.lot,
            "documentationId": self.documentationId,
            "agent": self.agent,
            "taskTotal": self.taskTotal,
            "currentTask": self.currentTask,
            "currentTaskPosition": self.currentTaskPosition,
            "status": self.status.value,
            "workspace": self.workspace,
        }


class _Registry:
    """At most one entry per workspace, behind one lock."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[str, Progress] = {}
        self._final: dict[str, Progress] = {}

    def arm(
        self,
        workspace: str,
        *,
        lot: str,
        agent: str,
        task_total: int,
        documentation_id: int,
    ) -> bool:
        """Register the workspace's entry; ``False`` when one is still running.

        The entry opens on its first task, so an armed lot is never read as
        having started nothing. Arming over an ended run replaces its final
        state, so the finals never outlive the run they belong to.
        """
        root = _canonical_root(workspace)
        with self._lock:
            if root in self._entries:
                return False
            self._final.pop(root, None)
            self._entries[root] = Progress(
                lot=lot,
                documentationId=documentation_id,
                agent=agent,
                taskTotal=task_total,
                currentTask=None,
                currentTaskPosition=None,
                status=LotStatus.RUNNING,
                workspace=root,
            )
            return True

    def advance(self, workspace: str, position: int, name: str) -> None:
        """Move the run onto one task: the counter and the current task."""
        root = _canonical_root(workspace)
        with self._lock:
            entry = self._entries.get(root)
            if entry is not None:
                self._entries[root] = Progress(
                    lot=entry.lot,
                    documentationId=entry.documentationId,
                    agent=entry.agent,
                    taskTotal=entry.taskTotal,
                    currentTask=name,
                    currentTaskPosition=position,
                    status=entry.status,
                    workspace=root,
                )

    def end(self, workspace: str, status: LotStatus) -> bool:
        """Record the run's ending: ``True`` when the run ended here.

        The entry leaves the live table and joins the finals, so the workspace
        is free for a new lot and the final status does not outlive the run. A
        late second ending (a Stop landing after the lot finished) finds no
        live entry and returns ``False``, leaving whatever holds the workspace
        alone. The caller frees the workspace's slot through the slot's own
        verb -- every ending frees it.
        """
        root = _canonical_root(workspace)
        with self._lock:
            entry = self._entries.pop(root, None)
            if entry is None or entry.status is not LotStatus.RUNNING:
                return False
            self._final[root] = replace(entry, status=status)
            return True

    def read(self, workspace: str) -> Progress | None:
        """The workspace's background lot's progress, or ``None``.

        A run that ended answers nothing: the status surface reads the lot's
        live progress, and "nothing running here" is the answer once the run
        is over.
        """
        with self._lock:
            return self._entries.get(_canonical_root(workspace))

    def final_status(self, workspace: str) -> LotStatus | None:
        """How the workspace's last background run ended, or ``None``."""
        with self._lock:
            entry = self._final.get(_canonical_root(workspace))
            return entry.status if entry is not None else None

    def is_running(self, workspace: str) -> bool:
        """Is a background lot **working** on this workspace right now?"""
        with self._lock:
            entry = self._entries.get(_canonical_root(workspace))
            return entry is not None and entry.status is LotStatus.RUNNING


#: The process-wide registry. One background lot per workspace; several
#: workspaces may each hold an entry.
REGISTRY = _Registry()
