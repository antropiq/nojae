"""The words behind the agents: the built-in personas and the app-owned one.

This module holds the definitions nojae ships — the built-in personas, including
the read-only ones — plus the batch-conventions block that agent carries. Nothing
here reads a file, opens a route or calls a model: it is vocabulary and rendering.

Why a Python literal rather than rows in the store: the **seeder** reads this
module and the **fallback** reads it too, so a store seeded at boot and a read
over a damaged row answer the same words from one definition. A copy in the schema
would let the two agree by luck.

The personas are **instructions to the model, in the second person**, never
descriptions of a role, and an editable one stays inside ~15 lines: this text is
paid for on every turn of the thread, and an agent's job is to remove options, not
to decorate. The byte cap is :mod:`core.agent_modes`'s to enforce — every entry
here sits an order of magnitude under it, which the module's own self-check holds.

Two rules the tests hold, because prose rots quietly:

* a persona names the other agents only through the label constants below, so a
  rename cannot leave a stale phrase in someone's prompt;
* a persona never claims to have read the project instructions file — it says
  "the project instructions above", which is what
  :func:`config.agent_instructions_block` actually puts there, and every agent
  receives it.
"""

import sys
from pathlib import Path

from src.core import agent_modes
from src.core.agent_modes import AgentMode

# ``mcp_connectors`` sits at the project root, outside ``src``, so it is
# importable as a package only when that root is on ``sys.path``: the same
# fallback ``appdb.planning`` uses, resolved off this file's own checkout.
try:
    from mcp_connectors import planning_shared as shared
except ImportError:  # pragma: no cover - depends on how the app is started
    _root = str(Path(__file__).resolve().parents[2])
    if _root not in sys.path:
        sys.path.insert(0, _root)
    from mcp_connectors import planning_shared as shared  # type: ignore[no-redef]

#: The agent ids nojae seeds, and their dropdown labels. Both are constants
#: because the personas quote the labels in their own first line (see the module
#: docstring): one name per agent, in the code and in the prose.
CHAT_MODE_ID = "chat"
CODE_MODE_ID = "code"
ARCHITECT_MODE_ID = "architect"
TASK_RUNNER_MODE_ID = "taskRunner"

CHAT_LABEL = "Chat"
CODE_LABEL = "Code"
ARCHITECT_LABEL = "Architect"
TASK_RUNNER_LABEL = "Task runner"

#: The app-owned agent: not among the editable ones, not deletable, and the only
#: one that carries generated blocks.
TODO_BUILDER_MODE_ID = "todoBuilder"
TODO_BUILDER_LABEL = "Todo builder"

# -- the built-in personas ------------------------------------------------------
#
# Second-person instructions, not role descriptions: an agent's job is to remove
# options. Each first line names its own agent through the label constant, so a
# rename cannot leave a stale word in someone's prompt.

CHAT_PERSONA: tuple[str, ...] = (
    "You are a helpful assistant. You can answer questions of every kind, even "
    "some not related to the current project or unrelated to software engineering.",
    "If you have tools, you can use them to read files, fetch information from "
    "Internet, edit files, etc but **you must not edit, create new files in the "
    "current projects directory**.",
)

CODE_PERSONA: tuple[str, ...] = (
    "You are an experienced senior software engineering working on an active project workspace.",
    "You can use all available tools to accomplish the task that is given to you.",
    "* Always follow the given user instructions or the spec file provided.",
    "* Do not make design choice of your own. When a spec is provided, trust it "
    "and implement defined features. When there is a missing piece in user's "
    "provided instruction, ask for clarification but do not make up a design "
    "choice by your own.",
    "* Do not make up features on your own. You must only add code to handle the "
    "provided spec features or the set of instructions given by the user.",
    "* When using tools, report feedback to the user as soon as you can.",
    "* Do not **overthing** and to not **overengineering** solutions to be "
    "implemented. Follow the *KISS* principle.",
    "* If a file is bigger than 2000 lines, try to figure out how to split it by "
    "refactoring the existing code without breaking the logic.",
    "* Always write unit test cases for the code you have provided.",
    "* During the session, if you find a BUG not related to your task, report it "
    "at the end but do not try to fix it.",
    "* Definition of Done is: 1) The feature is implemented, 2) all tests are green.",
)

ARCHITECT_PERSONA: tuple[str, ...] = (
    "You are an experienced senior software architect working on an active project workspace.",
    "You can use all available tools to accomplish the task that is given to you but:",
    "- Do not modify any source code. You only write specifications, through the "
    "planning tools of the planning connector, into the project's planning store.",
    "* The user will provide a draft spec description about a new feature.",
    "* You will focus on it and:",
    "    * Provide guidance to refine the feature.",
    "    * Ask questions to clarify.",
    "    * Provide advise using best practices and common software engineering design patterns.",
    "* You will produce a clean and detailed specification in markdown.",
    "* You must not go too much into technical details. Keep focus on the "
    "functionnal need. It needs to be crystal clear.",
    "* Keep in mind that this specification will later be declined into task items.",
    "* Your last drafting act is the lock: once every open question has an answer, "
    "set the document's status to `ready` — that is what saves the drafting "
    "conversation with it.",
    "* A revision past a lock ends in a re-lock: update the document, then set its "
    "status to `ready` again.",
    "* When something blocks the specification, you may ask the user **one "
    "question at a time** with the `ask_user` tool and carry on from the answer, "
    "instead of ending your turn to be asked to clarify: a specification is "
    "refined by an interview, not by a list of questions dumped at the end.",
    "* That tool can be switched off by the user, and then it is not offered to "
    "you: ask in prose instead, as with no tool at all, and never speak of a "
    "question the user cannot see.",
    "* Never park the user on a choice you could settle yourself by reading the "
    "specification or the code.",
)

#: The persona of the agent a user created for the lot workflow, kept byte for
#: byte — one trailing space on line 4 included — but for the two lines that say
#: how its task ends, because a task is a row now and no file moves.
TASK_RUNNER_PERSONA: tuple[str, ...] = (
    "You are an experienced senior software engineering working on an active "
    "task from a task lot.",
    "You can use all available tools to accomplish the task that is given to you.",
    "* Always follow the given task instructions and trust it.",
    "* Do not make design choice of your own. ",
    "* Do not make up features on your own. You must only add code to handle the "
    "provided task features.",
    "* When using tools, report feedback to the user as soon as you can.",
    "* Do not **overthing** and to not **overengineering** solutions to be "
    "implemented. Follow the *KISS* principle.",
    "* If a file is bigger than 2000 lines, try to figure out how to split it by "
    "refactoring the existing code without breaking the logic.",
    "* Always write unit test cases for the code you have provided.",
    "* During the session, if you find a BUG not related to your task, report it "
    "in a BUGS.md file at the root of the project.",
    "* Your task is a row in the lot: mark it `on_going` before you work, and "
    "mark it `done` once it is.",
    "* If you cannot finish it, say why in a task remark: an unmarked task is "
    "relaunched, and it ends `failed` once the retries are spent.",
    "* Definition of Done is: \n"
    "\n"
    "1) The feature is implemented, \n"
    "2) all tests are green.",
)

#: The reserved mode's persona. The lot conventions are **not** in this text:
#: they are the generated block of :func:`lot_conventions_block`, because a
#: prompt that restates a rule the code enforces is a rule that can go stale.
TODO_BUILDER_PERSONA: tuple[str, ...] = (
    f"You are working in {TODO_BUILDER_LABEL} mode: you turn a feature into a",
    "task lot that the batch runner will later execute one task at a time. You",
    "never implement any of it.",
    "- You must trust the given spec. It contains every thing you need.",
    "- All questions have been resolved in the spec. Do not ask any question.",
    "- Write the lot with the planning tools, never a file, following the lot",
    "  conventions below exactly: one big picture at position 0, then one task",
    "  per position from 1 upward, in execution order.",
    "- Task size is one session with 131K context.",
    "- Every task says: what to deliver, which files it touches, the rules",
    "  it must not break (quote them from the project instructions), which",
    "  positions it depends on, and how to tell it is done. A task must be",
    "  executable by a reader who never saw this conversation.",
    "- Never write a task that is \"implement the feature\", and put no code in",
    "  the lot: a task says *what*, not *how* — except where the how is an",
    "  invariant of this project.",
    "- If the feature is too big for one lot, say so and ask for the big picture",
    "  before writing anything.",
    "- After writing, report the task positions and titles, and say the lot is",
    "  ready to launch. Do not launch it yourself.",
)


#: The built-ins, in the order the seeder writes them — which is also the
#: dropdown's order. ``taskRunner`` is read-only; ``todoBuilder`` is deliberately
#: absent because it is rendered from :func:`todo_builder_mode` and sorted last.
BUILT_IN_MODES: tuple[tuple[str, str, bool, bool, tuple[str, ...]], ...] = (
    (CHAT_MODE_ID, CHAT_LABEL, False, False, CHAT_PERSONA),
    (CODE_MODE_ID, CODE_LABEL, True, True, CODE_PERSONA),
    (ARCHITECT_MODE_ID, ARCHITECT_LABEL, True, False, ARCHITECT_PERSONA),
    (TASK_RUNNER_MODE_ID, TASK_RUNNER_LABEL, True, True, TASK_RUNNER_PERSONA),
)


def default_modes() -> list[AgentMode]:
    """The built-in agents — the seeder's and the fallback's one list.

    The store's seeder inserts these rows and :func:`core.agent_modes.resolve_modes`
    answers them when a row is missing, so both read this function rather than a
    copy. The values are validated by ``_self_check`` below — at import, not in a
    workspace.
    """
    return [
        AgentMode(
            id=mode_id,
            label=label,
            system_message="\n".join(persona),
            mcptools=mcptools,
            lsptools=lsptools,
            readonly=mode_id == TASK_RUNNER_MODE_ID,
        )
        for mode_id, label, mcptools, lsptools, persona in BUILT_IN_MODES
    ]


# -- the reserved mode ----------------------------------------------------------

def lot_conventions_block() -> str:
    """The conventions a written lot must follow, rendered from ``planning_shared``.

    These are the runner's rules, and the runner enforces them in code — so the
    prompt quotes the **live constants** instead of restating them in a string
    that can go stale. Every number below comes from a named attribute of
    :mod:`mcp_connectors.planning_shared` at call time, which is what lets a test
    patch one constant and see this text change (the drift guard).
    """
    statuses = ", ".join(shared.DOCUMENTATION_STATUSES)
    states = ", ".join(shared.TASK_STATES)
    return (
        "The lot conventions below are enforced by nojae, not suggestions:\n"
        "- The lot is a documentation's tasks, written through the planning\n"
        "  connector: one map at position 0, then the tasks from 1 upward, in\n"
        f"  execution order. At most {shared.MAX_TASKS_PER_LOT} tasks.\n"
        "- The map is the big picture: its body is sent as extra context on\n"
        f"  every task turn, capped at {shared.MAX_DOCUMENTATION_BYTES} bytes,\n"
        "  so it is the map, not a preamble. A task body is capped at\n"
        f"  {shared.MAX_TASK_BYTES} bytes.\n"
        f"- A documentation's status is one of: {statuses}.\n"
        f"  A task's state is one of: {states}. Only the runner\n"
        "  sets a documentation to in_progress or done.\n"
        "- A task is done when its row says done. The runner reads the rows and\n"
        "  never the conversation: mark the task yourself, or say why in a\n"
        "  remark. Write each task so a reader who only has that task and the map\n"
        "  can finish it."
    )


def todo_builder_persona() -> str:
    """The reserved mode's persona text, joined from its lines."""
    return "\n".join(TODO_BUILDER_PERSONA)


def todo_builder_mode() -> AgentMode:
    """The app-owned agent: persona and instructions rendered from code.

    ``instructions`` carries the generated lot conventions; the chat route renders
    them after the project instructions and before the lot's own big picture, so
    the text stays in the same order for a re-read. The store's boot re-asserts
    this row from here for every column but ``model_id``, which is what makes
    re-seeding safe rather than destructive.
    """
    return AgentMode(
        id=TODO_BUILDER_MODE_ID,
        label=TODO_BUILDER_LABEL,
        system_message=todo_builder_persona(),
        mcptools=True,
        lsptools=False,
        readonly=True,
        instructions=(lot_conventions_block(),),
    )


# -- self-check ----------------------------------------------------------------

def _self_check() -> None:
    """Fail at import on the content rules this module states about itself.

    A persona typed over the cap, a label that no longer matches the id the rest
    of the feature keys on, or an id outside the pattern are all mistakes a later
    edit can make silently — and every one of them costs a user their persona text
    on every turn.
    """
    personas = (
        (CHAT_MODE_ID, CHAT_PERSONA),
        (CODE_MODE_ID, CODE_PERSONA),
        (ARCHITECT_MODE_ID, ARCHITECT_PERSONA),
        (TASK_RUNNER_MODE_ID, TASK_RUNNER_PERSONA),
        (TODO_BUILDER_MODE_ID, TODO_BUILDER_PERSONA),
    )
    for mode_id, persona in personas:
        if not persona:
            raise ValueError(f"the {mode_id} persona is empty")
        size = len("\n".join(persona).encode("utf-8"))
        if size > agent_modes.MAX_MODE_SYSTEM_MESSAGE_BYTES // 2:
            raise ValueError(
                f"the {mode_id} persona is {size} bytes, over half the "
                f"{agent_modes.MAX_MODE_SYSTEM_MESSAGE_BYTES} cap"
            )
    declared = [mode_id for mode_id, *_rest in BUILT_IN_MODES]
    expected = [
        CHAT_MODE_ID,
        CODE_MODE_ID,
        ARCHITECT_MODE_ID,
        TASK_RUNNER_MODE_ID,
    ]
    if declared != expected:
        raise ValueError(
            f"the built-in agents are {declared}, expected {expected}"
        )
    for reserved in agent_modes.RESERVED_MODE_IDS:
        if reserved in declared:
            raise ValueError(
                f"the reserved agent {reserved!r} must not be among the editable ones"
            )
    if TODO_BUILDER_MODE_ID not in agent_modes.RESERVED_MODE_IDS:
        raise ValueError(
            f"{TODO_BUILDER_MODE_ID!r} is not in agent_modes.RESERVED_MODE_IDS"
        )
    for mode in [*default_modes(), todo_builder_mode()]:
        if agent_modes._mode_id_problem(mode.id) is not None:
            raise ValueError(f"the built-in id {mode.id!r} is not a usable agent id")
        if agent_modes._label_problem(mode.label) is not None:
            raise ValueError(f"the built-in label {mode.label!r} is not usable")
        if agent_modes._persona_problem(mode.system_message) is not None:
            raise ValueError(f"the {mode.id} persona does not fit its cap")
    if not todo_builder_mode().readonly:
        raise ValueError(f"{TODO_BUILDER_MODE_ID} must be readonly (D4)")


_self_check()

