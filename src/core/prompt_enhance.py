"""The composer's enhance ask: one question, one attempt, one answer.

The magic stick over the draft field. What the user typed becomes a question the
**active agent's model** answers, and its answer becomes the new draft — so this
is the app's third kind of model call, next to the chat turn and the connector
wizard's steps, and it follows the wizard's rules on purpose:

* **one seam, one attempt.** The call goes out through :func:`send`, which is
  :func:`core.llmkit.chat_completion` and nothing else — tool-less and
  non-streaming by construction — and it never retries. The endpoint's own
  sentence is the answer to a refused call, and the user presses the button
  again.
* **the connection is an argument.** ``model``, ``server_url``, ``api_key`` and
  the sampling come in a :class:`Connection` the route resolved once. Nothing
  here reads a store, a request or an ``.env``.
* **one question, and the agent's persona is not in it.** The draft is a message
  to rewrite, not a task to perform: the question is
  :func:`core.prompts.enhance_messages`, which carries the agent's persona in no
  part. The *agent* is what was asked — it is its model, its connection and its
  sampler that do the rewriting.
* **no numbers, ever.** The answer's usage is discarded and no timing is taken.

:func:`send` is the test's seam: a test re-points that one attribute and captures
the request, rather than patching ``llmkit`` globally.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

import httpx

from src.core import prompts
from src.core.llmkit import LLMRequestError, chat_completion

#: The outcomes, spelled once so the route and the client cannot drift apart.
#: ``failed`` carries the sentence; the other two never do.
OK = "ok"
FAILED = "failed"

#: What a failure that is not the endpoint's own says. The endpoint refusal is
#: **not** prefixed: ``str(LLMRequestError)`` already names the status, the URL
#: and the upstream message.
UNREACHABLE_LEAD = "Could not reach the model endpoint: "
FAILED_LEAD = "The model call failed: "
BLANK_SENTENCE = prompts.NO_ANSWER_SENTENCE


@dataclass(frozen=True)
class Connection:
    """One resolved model connection, as the ask receives it."""

    model: str
    server_url: str
    api_key: str = ""
    sampling: Mapping[str, Any] = field(default_factory=dict)


def send(
    *,
    model: str,
    server_url: str,
    messages: list[dict[str, str]],
    api_key: str,
    sampling: Mapping[str, Any],
) -> dict[str, Any]:
    """The one seam call this module makes — and the test's one patchable name."""
    return chat_completion(
        model=model,
        server_url=server_url,
        messages=messages,
        api_key=api_key,
        sampling=dict(sampling or {}),
    )


def _answer_text(payload: Any) -> str:
    """The one assistant text an OpenAI-shaped body carries, else nothing.

    A body with no choices and no message content reads as an empty answer, which
    :func:`enhance` reports as its own named state: the model answered, and said
    nothing.
    """
    if not isinstance(payload, dict):
        return ""
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices:
        return ""
    first = choices[0]
    message = first.get("message") if isinstance(first, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    return content if isinstance(content, str) else ""


def enhance(connection: Connection, draft: str, *, translate: bool = False) -> dict[str, Any]:
    """Rewrite ``draft`` once, and answer ``{"outcome", "text", "sentence"}``.

    ``translate`` asks for the answer in English. A blank or whitespace answer is
    ``failed`` carrying :data:`BLANK_SENTENCE` — never an empty ``text``, which
    would leave the user holding an emptied draft and no explanation. Nothing is
    re-written here: the answer travels as the model gave it, trimmed only of the
    padding a chat model puts around a reply.
    """
    try:
        payload = send(
            model=connection.model,
            server_url=connection.server_url,
            messages=prompts.enhance_messages(draft, translate=translate),
            api_key=connection.api_key,
            sampling=connection.sampling,
        )
    except LLMRequestError as exc:
        # The endpoint's own words, verbatim — status, URL and upstream message.
        return {"outcome": FAILED, "text": "", "sentence": str(exc)}
    except httpx.TransportError as exc:
        return {"outcome": FAILED, "text": "", "sentence": f"{UNREACHABLE_LEAD}{exc}"}
    except Exception as exc:  # noqa: BLE001 — a broken call is a named state
        return {"outcome": FAILED, "text": "", "sentence": f"{FAILED_LEAD}{exc}"}

    text = _answer_text(payload).strip()
    if not text:
        return {"outcome": FAILED, "text": "", "sentence": BLANK_SENTENCE}
    return {"outcome": OK, "text": text, "sentence": None}
