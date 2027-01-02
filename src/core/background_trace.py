"""The per-workspace frame trace of the one background lot it may run.

Keyed by the **workspace**, like the progress registry: one trace per workspace,
opened with the lot and replaced by the workspace's next lot. The trace carries
no standing -- the run's ending is read from the progress registry, which is the
one source of truth.

Core-only: pure state behind one lock, no HTTP types. Nothing is persisted; the
trace dies with the process.
"""

import threading
from dataclasses import dataclass

from src.core.workspace import canonical as _canonical_root

#: The cap, in UTF-8 bytes of the retained frames' text.
MAX_TRACE_BYTES = 256 * 1024


@dataclass(frozen=True)
class TraceFrame:
    """One frame of the trace: the frame as its own JSON text, unaltered."""

    task: int | None
    kind: str
    text: str


@dataclass(frozen=True)
class Trace:
    """One workspace's trace: its frames oldest first, and how many went."""

    workspace: str
    documentationId: int
    lot: str
    taskTotal: int
    frames: tuple[TraceFrame, ...]
    dropped: int


class _Registry:
    """At most one trace per workspace, behind one lock."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._traces: dict[str, Trace] = {}

    def open(
        self,
        workspace: str,
        *,
        documentation_id: int,
        lot: str,
        task_total: int,
    ) -> None:
        """Start a fresh trace, replacing whatever the workspace held."""
        root = _canonical_root(workspace)
        with self._lock:
            self._traces[root] = Trace(
                workspace=root,
                documentationId=documentation_id,
                lot=lot,
                taskTotal=task_total,
                frames=(),
                dropped=0,
            )

    def append(self, workspace: str, frame: TraceFrame) -> None:
        """Append one frame, then enforce the bound; a no-op with no trace."""
        root = _canonical_root(workspace)
        with self._lock:
            trace = self._traces.get(root)
            if trace is None:
                return
            frames = [*trace.frames, frame]
            dropped = trace.dropped
            # The oldest frames go first; a single frame over the cap is kept
            # whole, alone, and is never cut.
            while len(frames) > 1 and _text_bytes(frames) > MAX_TRACE_BYTES:
                frames.pop(0)
                dropped += 1
            self._traces[root] = Trace(
                workspace=trace.workspace,
                documentationId=trace.documentationId,
                lot=trace.lot,
                taskTotal=trace.taskTotal,
                frames=tuple(frames),
                dropped=dropped,
            )

    def read(self, workspace: str) -> Trace | None:
        """The workspace's trace, or ``None`` when it holds none."""
        with self._lock:
            return self._traces.get(_canonical_root(workspace))


def _text_bytes(frames: list[TraceFrame]) -> int:
    """The retained frames' text, in UTF-8 bytes."""
    return sum(len(frame.text.encode("utf-8")) for frame in frames)


#: The process-wide registry. One trace per workspace; several workspaces may
#: each hold one.
TRACES = _Registry()
