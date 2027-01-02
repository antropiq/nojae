"""The turn's own answer to one tool name: ``ask_user``, and the click that ends it.

The park lives here, not in the loop: the tool loop already calls one executor
synchronously and feeds its text back as the tool result, so a call that blocks
until the user acts is a supported shape and the loop needs no new frame, flag or
branch for it.

The factory is built **per turn**, from the facts that only exist inside a chat
post: the folder and tab session the question is keyed on, the reply's ``emit``,
and the two flags that end a parked wait.

The route beside it is the other end of the same slot: the one way a tab puts an
answer into the reply parked on it.
"""

import threading
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.inputs import ChatAnswerIn
from src.api.routes.seam import request_language, require_workspace
from src.api.routes.session import session_of
from src.core import interaction
from src.core.llm import Emit
from src.core.messages import render

router = APIRouter()

#: What one question call answers: the tool's arguments in, the model's text out.
AnswerTool = Callable[[dict[str, Any]], str]

#: Each way a settle can miss, and the key naming the state the user is in.
_REFUSAL_KEYS: dict[interaction.Settle, str] = {
    interaction.Settle.NOTHING_PENDING: "chat.answer.none_pending",
    interaction.Settle.WRONG_QUESTION: "chat.answer.other_question",
    interaction.Settle.ALREADY_SETTLED: "chat.answer.already_answered",
}


def _arguments(arguments: dict[str, Any]) -> tuple[str, list[str]]:
    """The question and its labels as the call carried them.

    Read through ``.get`` so a call with a missing or wrongly-typed field is
    refused by the registry's own caps rather than raising here.
    """
    question = arguments.get("question")
    options = arguments.get("options")
    labels = options if isinstance(options, (list, tuple)) else []
    return (question if isinstance(question, str) else ""), list(labels)


def interaction_executor(
    folder: str,
    session: str,
    emit: Emit,
    pause_event: threading.Event | None = None,
    cancel_event: threading.Event | None = None,
) -> AnswerTool:
    """Answer ``ask_user`` for one turn: the frame, the park, the result.

    Every exit releases the slot, so nothing is left parked when the call returns
    for any reason -- an answer, a dismissal, a pause, a cancel or an exception
    raised inside.
    """
    # The slot is released on every exit, so the user's refusal has to be
    # remembered by the turn itself: the registry's memory would go with it, and
    # a question asked after a close would put the panel back under the cursor.
    refused_this_turn = False

    def answer(arguments: dict[str, Any]) -> str:
        nonlocal refused_this_turn
        if refused_this_turn or interaction.declined(folder, session):
            return interaction.DECLINED_REFUSAL
        question, labels = _arguments(arguments)
        try:
            try:
                pending = interaction.ask(folder, session, question, labels)
            except interaction.QuestionRefusal as refusal:
                # A refused call is shown to nobody: the sentence is the model's
                # to act on, so it can ask again inside the caps.
                return str(refusal)
            emit({
                "event": "interaction",
                "id": pending.question_id,
                "question": pending.question,
                "options": list(pending.options),
            })
            end = interaction.wait(pending, pause_event, cancel_event)
        finally:
            interaction.release(folder, session)
        if end is interaction.WaitEnd.ANSWERED:
            return interaction.ANSWER_SENTENCE.format(label=pending.answer or "")
        if end is interaction.WaitEnd.DISMISSED:
            refused_this_turn = True
            return interaction.DISMISSAL_SENTENCE
        return interaction.UNANSWERED_SENTENCE

    return answer


@router.post("/chat/answer", status_code=200)
async def post_chat_answer(body: ChatAnswerIn, request: Request) -> dict[str, Any]:
    """Put one answer into the reply this tab has parked on a question.

    The seam is the Pause request's: this folder and this tab's session, in that
    order, so a request wrong about the folder hears the seam first and a request
    naming no tab is refused by the session header's own sentence. A sibling tab
    therefore cannot answer another tab's question — the pair holds nothing it
    can settle.

    A late click changes nothing: it cannot overwrite a settled answer, wake the
    wait a second time or feed the model anything. It is a 409 naming the state
    the user is actually in, so the panel can go inert on a true answer.
    """
    resolved = require_workspace(request)
    session = session_of(request)
    outcome = (
        interaction.dismiss(resolved.root, session, body.questionId)
        if body.dismiss
        else interaction.answer(
            resolved.root, session, body.questionId, body.label or ""
        )
    )
    if outcome is interaction.Settle.ANSWERED:
        return {"dismissed": "accepted"} if body.dismiss else {"answered": "accepted"}
    raise HTTPException(
        status_code=409,
        detail=render(
            _REFUSAL_KEYS[outcome], {"root": resolved.root}, request_language(request)
        ),
    )
