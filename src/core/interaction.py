"""The question one reply asks, and the wait that ends it four ways.

A question is held on one ``(folder, session)`` slot -- the pair a chat reply's
pause handle is keyed on -- so only the tab whose reply asked it can answer it.
Nothing is persisted: a pending question is a live stream's fact and dies with
the stream.

The wait has no timeout. A parked worker blocks in :func:`wait` until the user
answers, dismisses, pauses the reply or cancels it, and the two flags are looked
at between short waits on the answer event -- which is how a pause or a cancel
ends it without a timer anywhere in this module.
"""

import threading
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

#: The tool's name. The contract's name: a variant of it is another tool.
TOOL_NAME = "ask_user"

#: The app-owned connector row whose switch gates the tool. The row is a hub row
#: like every other, so the switch, the panel and the allowlist need no new
#: machinery — but no process is ever started for it.
CONNECTOR_ID = "interaction"

#: The caps a refused call is told about, so it can be asked again inside them.
QUESTION_CAP = 1000
OPTION_LABEL_CAP = 80
MIN_OPTIONS = 2
MAX_OPTIONS = 6

#: How long a parked wait sleeps between two looks at the pause and cancel flags.
WAIT_POLL_SECONDS = 0.05

#: One question slot: the folder a reply streams on and the tab session holding it.
Slot = tuple[str, str]

# The tool's own contract, as the model reads it. English, like the sentences
# below: a tool description and a tool result are the caller's contract, not UI
# text.
ASK_USER_DESCRIPTION = (
    f"Ask the user one question and wait for their choice. One question per call, "
    f"with {MIN_OPTIONS} to {MAX_OPTIONS} short option labels. The answer comes "
    f"back as the label the user clicked, verbatim. State the question in your "
    f"reply text as well as asking it — the panel is drawn in the reply, not "
    f"instead of it. The user may decline to pick any option, in which case they "
    f"answer in the prompt and you must not ask again this turn. The answer does "
    f"not survive into your next turn, so write the decision into your reply "
    f"where it will be read again."
)

#: The tool as offered to the model: the OpenAI function-calling shape.
ASK_USER_TOOL: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": TOOL_NAME,
        "description": ASK_USER_DESCRIPTION,
        "parameters": {
            "type": "object",
            "properties": {
                "question": {"type": "string", "description": "The question."},
                "options": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "The short labels the user may click.",
                },
            },
            "required": ["question", "options"],
        },
    },
}


class QuestionRefusal(Exception):
    """One sentence a refused call answers with, so it can be asked again.

    The sentence is English and written for the caller, not for a screen: it
    names the rule broken and by how much, which is all that is needed to fix
    the call.
    """


class Settle(StrEnum):
    """How an ``answer()`` or a ``dismiss()`` landed."""

    ANSWERED = "answered"
    NOTHING_PENDING = "nothing_pending"
    WRONG_QUESTION = "wrong_question"
    ALREADY_SETTLED = "already_settled"


class WaitEnd(StrEnum):
    """What ended a parked wait."""

    ANSWERED = "answered"
    DISMISSED = "dismissed"
    PAUSED = "paused"
    CANCELLED = "cancelled"


@dataclass
class Pending:
    """One question asked and not yet settled, and the event its wait blocks on."""

    folder: str
    session: str
    question_id: str
    question: str
    options: tuple[str, ...]
    answer: str | None = None
    dismissed: bool = False
    settled: threading.Event = field(default_factory=threading.Event)


# The refusals, each naming the rule and the amount by which the call missed it.

_REFUSE_BLANK_QUESTION = (
    "The question is empty; it has to be text the user can read."
)

_REFUSE_QUESTION_LONG = (
    "The question is {size} characters, {over} over the {cap}-character question "
    "cap."
)

_REFUSE_TOO_FEW_OPTIONS = (
    "A question offers at least {minimum} options; this one offers {found}."
)

_REFUSE_TOO_MANY_OPTIONS = (
    "A question offers at most {maximum} options; this one offers {found}, {over} "
    "over."
)

_REFUSE_BLANK_OPTION = (
    "Option {position} is empty; every option is one short label the user clicks."
)

_REFUSE_OPTION_LONG = (
    "Option {position} is {size} characters, {over} over the {cap}-character "
    "option cap."
)

_REFUSE_ALREADY_PENDING = (
    "This reply already has a question pending; it has to be answered, dismissed "
    "or ended before another one is asked."
)

# What the model gets back once a question settled, or was refused. These are
# tool results, so they are English and untranslated like the refusals above:
# the model is the reader, not the screen.

#: An answer: one short line naming whose it is, the label verbatim.
ANSWER_SENTENCE = "The user's answer is: {label}"

#: A dismissal: the user will say it in the prompt, so the turn stops asking.
DISMISSAL_SENTENCE = (
    "The user chose none of the options and will answer in the prompt instead. "
    "Stop asking and yield the floor."
)

#: A question asked after a dismissal: without it, the panel's close means nothing.
DECLINED_REFUSAL = (
    "The user declined to answer, so no further question may be asked this turn. "
    "Continue without one, or let them answer in the prompt."
)

#: The reply ended before the user chose, so nothing was ever answered.
UNANSWERED_SENTENCE = (
    "The question was never answered: the reply ended before the user chose an "
    "option."
)


def _checked(question: str, options: Sequence[str]) -> tuple[str, tuple[str, ...]]:
    """The question and its labels, or the sentence refusing the call.

    The texts are kept as they were given: a label is handed back verbatim, so
    trimming it here would change the answer the caller receives.
    """
    text = question or ""
    if not text.strip():
        raise QuestionRefusal(_REFUSE_BLANK_QUESTION)
    if len(text) > QUESTION_CAP:
        raise QuestionRefusal(
            _REFUSE_QUESTION_LONG.format(
                size=len(text), over=len(text) - QUESTION_CAP, cap=QUESTION_CAP
            )
        )
    labels = tuple(options)
    if len(labels) < MIN_OPTIONS:
        raise QuestionRefusal(
            _REFUSE_TOO_FEW_OPTIONS.format(minimum=MIN_OPTIONS, found=len(labels))
        )
    if len(labels) > MAX_OPTIONS:
        raise QuestionRefusal(
            _REFUSE_TOO_MANY_OPTIONS.format(
                maximum=MAX_OPTIONS, found=len(labels), over=len(labels) - MAX_OPTIONS
            )
        )
    for position, label in enumerate(labels, start=1):
        if not (label or "").strip():
            raise QuestionRefusal(_REFUSE_BLANK_OPTION.format(position=position))
        if len(label) > OPTION_LABEL_CAP:
            raise QuestionRefusal(
                _REFUSE_OPTION_LONG.format(
                    position=position,
                    size=len(label),
                    over=len(label) - OPTION_LABEL_CAP,
                    cap=OPTION_LABEL_CAP,
                )
            )
    return text, labels


class _Registry:
    """Every slot's question, behind one lock.

    A slot holds at most one question, and only while it is unsettled: a settled
    one stays until the turn's end releases the slot or the next question
    replaces it, which is what lets a late answer be told apart from an answer to
    a question that was never asked.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._held: dict[Slot, Pending] = {}
        self._declined: set[Slot] = set()

    def claim(self, slot: Slot, question: str, options: tuple[str, ...]) -> Pending | None:
        """Take the slot for a new question, or ``None`` when one is pending."""
        pending = Pending(
            folder=slot[0],
            session=slot[1],
            question_id=uuid.uuid4().hex,
            question=question,
            options=options,
        )
        with self._lock:
            held = self._held.get(slot)
            if held is not None and not held.settled.is_set():
                return None
            self._held[slot] = pending
            return pending

    def settle(
        self, slot: Slot, question_id: str, label: str | None, dismissed: bool
    ) -> Settle:
        """Settle the slot's question, or say why this call did not land."""
        with self._lock:
            held = self._held.get(slot)
            if held is None:
                return Settle.NOTHING_PENDING
            if held.question_id != question_id:
                return Settle.WRONG_QUESTION
            if held.settled.is_set():
                return Settle.ALREADY_SETTLED
            held.answer = label
            held.dismissed = dismissed
            held.settled.set()
            if dismissed:
                self._declined.add(slot)
            return Settle.ANSWERED

    def declined(self, slot: Slot) -> bool:
        with self._lock:
            return slot in self._declined

    def release(self, slot: Slot) -> None:
        with self._lock:
            self._held.pop(slot, None)
            self._declined.discard(slot)


#: The process's registry, so the tool, the wait and the answer route all meet
#: at the same slot. Nothing outlives the process: there is no store behind it.
REGISTRY = _Registry()


def ask(folder: str, session: str, question: str,
        options: Sequence[str]) -> Pending:
    """Hold one question on this slot, or raise the sentence refusing it."""
    text, labels = _checked(question, options)
    pending = REGISTRY.claim((folder, session), text, labels)
    if pending is None:
        raise QuestionRefusal(_REFUSE_ALREADY_PENDING)
    return pending


def answer(folder: str, session: str, question_id: str, label: str) -> Settle:
    """Settle the slot's pending question with the clicked label, verbatim."""
    return REGISTRY.settle((folder, session), question_id, label, dismissed=False)


def dismiss(folder: str, session: str, question_id: str) -> Settle:
    """Settle it with no choice taken, and remember that this slot declined."""
    return REGISTRY.settle((folder, session), question_id, None, dismissed=True)


def wait(pending: Pending, pause_event: threading.Event | None = None,
         cancel_event: threading.Event | None = None) -> WaitEnd:
    """Block until the question settles or the reply is paused or cancelled.

    A ``None`` flag means the caller has nothing of that kind, so it is not
    looked for. The wait never gives up on its own.
    """
    while True:
        if pending.settled.is_set():
            return WaitEnd.DISMISSED if pending.dismissed else WaitEnd.ANSWERED
        if pause_event is not None and pause_event.is_set():
            return WaitEnd.PAUSED
        if cancel_event is not None and cancel_event.is_set():
            return WaitEnd.CANCELLED
        pending.settled.wait(WAIT_POLL_SECONDS)


def declined(folder: str, session: str) -> bool:
    """Did this slot's user decline to answer? The turn's memory of the **X**."""
    return REGISTRY.declined((folder, session))


def release(folder: str, session: str) -> None:
    """Forget this slot's question and its declined memory. Idempotent."""
    REGISTRY.release((folder, session))
