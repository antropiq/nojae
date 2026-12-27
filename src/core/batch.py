"""Batch mode's two lot reads and its launch rules, all answered from the store.

The dropdown lists the launchable documentations of the request's workspace --
``taskified`` and ``in_progress`` (id, title, task count); the lot read carries
the **big picture's** body -- the one body a task turn is given as extra context
-- plus each task's id,
``position``, title, ``state`` and its markdown body, which is the message the
turn that runs it sends: no file holds a lot any more, so the app hands the row
over. Both take the folder the seam resolved and never a path a caller typed, so
nothing can reach another project's rows.

``BatchListingError`` is the module's one refusal: a status and a
:class:`~src.core.messages.Refusal`, which the route renders in the request's
language.
"""

from typing import Any

from src.config import PROJECT_ROOT
from src.core import agent_modes, appdb
from src.core import workspace as workspace_seam
from src.core.messages import Refusal, render

# ``planning_shared`` lives outside ``src`` so the stdio connectors can read it
# too, so it is imported the way the rest of the app imports it: the project root
# is not always on ``sys.path``. It is pure rules -- no database, no file -- so it
# is bound here at import.
try:
    from mcp_connectors import planning_shared
except ImportError:  # pragma: no cover - depends on how the app is started
    import sys

    if str(PROJECT_ROOT) not in sys.path:
        sys.path.insert(0, str(PROJECT_ROOT))
    from mcp_connectors import planning_shared  # type: ignore[no-redef]


#: The statuses a lot may be launched from: a fresh ``taskified`` lot, and a lot
#: a run left ``in_progress`` — the restart case. A run that died without closing
#: its lot leaves the document there, and the open is what frees its stale rows
#: and runs the lot again.
LAUNCHABLE_STATUSES = (planning_shared.TASKIFIED, planning_shared.IN_PROGRESS)


class BatchListingError(Exception):
    """A listing request that must be refused, carrying the refusal to answer with.

    The status belongs to the core because the rules below *are* the endpoint's
    contract, which ``routes`` only re-raises. The refusal is a
    :class:`~src.core.messages.Refusal` — a code and its parameters, never an
    assembled sentence — which ``routes`` renders in the request's language.
    ``args[0]`` is that sentence (English), so ``str(exc)`` still reads for a
    log.
    """

    def __init__(self, status_code: int, refusal: Refusal) -> None:
        super().__init__(render(refusal.key, refusal.params, None))
        self.status_code = status_code
        self.refusal = refusal
        self.detail = self.args[0]


# -- the store-backed reads ------------------------------------------------------
#
# Two reads and one gate, all three answered from the planning store: the dialog's
# dropdown, the lot a turn is launched on, and the launch's own two rules. The
# folder comes from the seam (``require_workspace``), never from a field the
# client types, so a read can only ever reach the request's own project.


def _store_refusal(exc: appdb.AppStoreError) -> BatchListingError:
    """A store refusal as this module's own, carrying the store's key and params."""
    refusal = exc.refusal or Refusal("refusal.unnamed", {})
    return BatchListingError(422, refusal)


def runner_agent() -> dict[str, Any]:
    """The agent every task turn runs as, named so the client can put it on screen.

    A lot never runs as whatever agent the composer happens to show: its turns run
    as nojae's own Task runner, and this is the only place its id is looked up for
    the batch surface. The client switches to it at the launch and never spells an
    id of its own, and ``runnable`` says whether its row has a model at all — an
    agent with none cannot run a task, and no other agent stands in for it.
    """
    mode = agent_modes.lot_runner_mode()
    if mode is None:
        return {"id": None, "label": None, "runnable": False}
    row, _findings = appdb.resolve_agent(mode.id)
    return {
        "id": mode.id,
        "label": mode.label,
        "runnable": bool(row and row.get("modelId")),
    }


def documentations(folder: str) -> dict[str, Any]:
    """The launchable documentations of ``folder``, with their task count.

    The dropdown's whole source: a ``taskified`` document holds a well-formed lot
    ready to launch, and an ``in_progress`` one is a lot a run left behind — the
    restart case, offered so a stuck lot can be launched again. A project nobody
    has planned in answers an empty list -- there is no folder to be missing any
    more, so "nothing here yet" is not an error.

    ``runnerAgent`` rides along, because it is the other half of the same question
    the dialog asks: which lot may run, and as which agent.
    """
    try:
        rows = [
            *appdb.planning_documentations(folder, planning_shared.TASKIFIED),
            *appdb.planning_documentations(folder, planning_shared.IN_PROGRESS),
        ]
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc
    rows.sort(key=lambda row: row["title"])
    return {
        "workspace": workspace_seam.canonical(folder),
        "documentations": [
            {"id": row["id"], "title": row["title"], "taskCount": row["taskCount"]}
            for row in rows
        ],
        "runnerAgent": runner_agent(),
    }


def lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """One documentation's lot: the map's body, and each task with its body.

    Both bodies travel because the run needs both: the map is every turn's extra
    context, and a task's markdown **is** the message its turn sends -- the app
    hands it over because the model can no longer open a file to find it. A
    documentation that is not ``folder``'s is the store's refusal, which names
    what the workspace holds instead.
    """
    try:
        found = appdb.planning_task_lot(folder, documentation_id, with_bodies=True)
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc
    return {"workspace": workspace_seam.canonical(folder), **found}


def runnable_lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """The lot of a launchable documentation, or the refusal naming its status.

    A lot may be launched from ``taskified`` — the state only the Todo builder's
    validated move makes — and from ``in_progress``, the state a run left a lot
    in when it died without closing it: the restart case. Anything else answers
    what the document is instead, so the dialog can say what to do next.
    """
    found = lot(folder, documentation_id)
    _launchable_or_refusal(found)
    return found


def _launchable_or_refusal(document: dict[str, Any]) -> dict[str, Any]:
    """The documentation of a launchable lot, or the refusal naming its status.

    Asked of a row rather than of a whole lot, because the run's own writes judge
    the document alone: reading the task bodies to check a status would be a lot
    read per launch, and the lot can hold a hundred of them.
    """
    if document["status"] not in LAUNCHABLE_STATUSES:
        raise BatchListingError(
            422,
            Refusal(
                "batches.documentation_not_taskified",
                {"title": document["title"], "status": document["status"]},
            ),
        )
    return document


def _has_work_to_run(document: dict[str, Any]) -> bool:
    """Whether a lot still holds work for a launch to run.

    A ``ready`` task is the work. An ``on_going`` row is the stale claim of a run
    that died — the open resets it back to ``ready`` — so it is work too, and the
    restart is what runs it again.
    """
    return any(
        task["state"] in (planning_shared.TASK_READY, planning_shared.ON_GOING)
        for task in document["tasks"]
    )


def launchable_lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """The lot a launch may run, or the refusal that says what to do next.

    Two rules, and each refusal names its remedy: the document must be launchable
    (``taskified`` or ``in_progress``), and its lot must still hold work to run.
    """
    found = runnable_lot(folder, documentation_id)
    if not _has_work_to_run(found):
        raise BatchListingError(
            422, Refusal("batches.lot_without_ready_task", {"title": found["title"]})
        )
    return found


# -- the run's own writes -------------------------------------------------------
#
# Both runners -- the browser's loop and the server-side one -- owe the store the
# same two moves, and both pay them here so neither can drift: a launch **opens**
# the lot, and its ending **closes** it. The task rows themselves are nobody else's
# business: each goes ``ready -> on_going`` on its turn and ``on_going -> done`` by
# the agent that did the work, so the lot's own state is the sum of those rows.


def open_lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """Take one launchable lot into a run, and answer the lot as launched.

    The writes, in the order the rows have to move:

    * every ``on_going`` task of the lot goes back to ``ready`` — the claim that
      justified them died with the tab or the process that made it, and the caller
      holds the workspace's slot, so no live turn is stepped on;
    * the **map** moves ``ready -> on_going`` when it is still ``ready``. It is
      not a step of the run; it is the row that says the lot itself is running;
    * the **document** moves ``taskified -> in_progress``, which is what takes it
      out of the dialog's list for as long as the run lasts. A lot already
      ``in_progress`` — the restart case — keeps the status it has.

    A lot left with no ``ready`` task after the reset is refused, so a launch
    that cannot run moves the document and the map no further.
    """
    try:
        document = appdb.planning_documentation(folder, documentation_id)
        _launchable_or_refusal(document)
        found = appdb.planning_reset_stale_tasks(folder, documentation_id)
        if not any(
            task["state"] == planning_shared.TASK_READY for task in found["tasks"]
        ):
            raise BatchListingError(
                422, Refusal("batches.lot_without_ready_task", {"title": found["title"]})
            )
        picture = found["bigPicture"]
        if picture is not None and picture["state"] == planning_shared.TASK_READY:
            appdb.planning_set_task_state(folder, picture["id"], planning_shared.ON_GOING)
        if document["status"] != planning_shared.IN_PROGRESS:
            appdb.planning_set_documentation_status(
                folder, documentation_id, planning_shared.IN_PROGRESS
            )
        # Re-read rather than patch the reset's answer: what a launch is handed is
        # the lot **as the run opened it**, map row and status included.
        return appdb.planning_task_lot(folder, documentation_id)
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc


def close_lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """End one lot's document half, judged by its task rows and nothing else.

    Every task reading ``done`` is the lot being over: the map moves
    ``on_going -> done`` and the document ``in_progress -> done``, which is what
    keeps a finished lot out of the next launch's list. Anything else is a lot
    that stopped short — its document goes back to ``taskified`` so the lot is
    launchable again, and its map row **stays** ``on_going``, because the lot was
    left mid-run and that is the state its next launch reads.

    Only a document the run had moved ``in_progress`` is settled: a launch that
    refused before it began leaves its document where it found it.
    """
    try:
        current = appdb.planning_documentation(folder, documentation_id)
        if current["status"] != planning_shared.IN_PROGRESS:
            return current
        found = appdb.planning_task_lot(folder, documentation_id)
        complete = bool(found["tasks"]) and all(
            task["state"] == planning_shared.TASK_DONE for task in found["tasks"]
        )
        picture = found["bigPicture"]
        if complete:
            if picture is not None and picture["state"] == planning_shared.ON_GOING:
                appdb.planning_set_task_state(folder, picture["id"], planning_shared.TASK_DONE)
            target = planning_shared.DONE
        else:
            target = planning_shared.TASKIFIED
        return appdb.planning_set_documentation_status(
            folder, documentation_id, target
        )
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc

