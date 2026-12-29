"""The two call shapes, the error types, the verdict on a failure, the URL rules.

The mechanism half of the package that speaks HTTP to a model endpoint: one
POST to ``{server_url}/chat/completions``, streaming or not. The tuning
numbers it reads live in :mod:`llmkit.constants`; the SSE frames are decoded
by :mod:`llmkit.sse`. Like everything under ``core/`` it imports no FastAPI,
emits no events and never reads ``.env``: the caller passes ``model`` /
``server_url`` / ``api_key`` / ``sampling`` in, exactly as it passed them to
the call this package replaces.

Three invariants hold here and nowhere else may they bend:

* the ``sampling`` dict is merged into the request body **verbatim** --
  ``top_k``, ``min_p`` and ``repeat_penalty`` are llama.cpp sampler names,
  and a client that whitelisted OpenAI's own list would silently change the
  model's sampling;
* the model name travels **bare** -- no provider prefix is ever prepended,
  because ``openai/qwen3.8-...`` reaches llama-swap as a 404;
* the ``messages`` are **sanitized** on the way out (:mod:`llmkit.sanitize`)
  -- a conversation can never smuggle a delimiter-wrapped control-token run
  into the prompt, and no caller can skip the pass because both call shapes
  make it here.

One ``httpx.Client`` per call, owned and closed by the returned stream:
nothing in here holds a reference across requests.
"""

import json
import logging
from collections.abc import Iterator
from typing import Any

import httpx

from . import constants
from .sanitize import sanitize_messages
from .sse import iter_chunks

logger = logging.getLogger(constants.DEBUG_LOGGER_NAME)


def debug_enabled() -> bool:
    """Whether the request payload is logged at DEBUG.

    A module-level hook, off by default: the debug switch itself lives in
    ``config`` (the ``--llm-debug`` boot flag), a layer this core package must
    not import. The debug owner re-points this callable at its own predicate;
    the failed-call diagnosis itself does not wait for it -- it is in
    :meth:`LLMRequestError.__str__`, visible with the flag off.
    """
    return False


def ssl_verification_enabled() -> bool:
    """Whether a model endpoint's TLS certificate is verified.

    The sibling of :func:`debug_enabled`: a module-level hook, **true** by
    default (httpx's own behaviour, and the safe one), re-pointed by ``config``
    at the ``--ssl-verify`` boot flag. Off — the default the boot flag carries —
    a self-signed endpoint (llama-swap's own certificate, for one) connects
    instead of failing the handshake. The hook is read at call time, so the
    predicate is never held stale across a re-boot.
    """
    return True


def _client(timeout: httpx.Timeout) -> httpx.Client:
    """The one construction of an endpoint client: timeout plus TLS verdict.

    Both call shapes go through here so the ``verify`` answer cannot drift
    between the streaming and non-streaming halves of the seam.
    """
    return httpx.Client(timeout=timeout, verify=ssl_verification_enabled())


class LLMRequestError(Exception):
    """A call the server refused with a non-2xx answer.

    Carries the status, the upstream message and the URL. ``str()`` names both
    the status and the upstream message: both consuming loops do ``except
    Exception as exc`` and emit ``str(exc)`` straight into the UI's error
    line, so the message must be complete with the debug flag off; that flag
    only adds the request payload on top.
    """

    def __init__(self, status: int, message: str, url: str) -> None:
        self.status = status
        self.message = message
        self.url = url
        super().__init__(
            f"the model endpoint answered HTTP {status} for {url}: {message}"
        )


# The statuses that answer *try again*: a gateway that could not reach its own
# upstream, a rate limit, a request the server gave up on in time. The set is a
# **positive list**: a status outside it is a diagnosis, not a blip, and
# waiting on one would turn a one-second error line into a silent stall. A
# provider inventing a new code tomorrow is therefore final until someone
# decides otherwise here.
TRANSIENT_STATUSES = frozenset({408, 429, 500, 502, 503, 504})

# What an endpoint says when the prompt does not fit its window. llama.cpp,
# llama-swap and vLLM each spell it their own way, and all of them put it in the
# **body** of a 400 — the status alone cannot tell that failure from a revoked
# key, so this is the only place allowed to read the sentence.
CONTEXT_OVERFLOW_MARKERS = (
    "exceeds the context",
    "exceeds the model",
    "exceeds context",
    "context length exceeded",
    "context window exceeded",
    "request too large",
    "prompt is too long",
    "n_ctx",
)


def context_overflow(exc: BaseException) -> bool:
    """Whether a refusal says *the prompt does not fit the window*.

    A companion to :func:`another_attempt_may_help`, and deliberately **not**
    part of it: re-sending the identical prompt cannot fix an overflow, so an
    overflow is never waited on. The verdict is a name the caller can show and
    relaunch on, which is what a batch loop acts on.

    Only a ``400`` is considered, and only the endpoint's own ``message`` is
    read — never the whole sentence, so a URL or a status quoted inside a body
    cannot trip it.
    """
    if not isinstance(exc, LLMRequestError) or exc.status != 400:
        return False
    text = (exc.message or "").lower()
    return any(marker in text for marker in CONTEXT_OVERFLOW_MARKERS)


# Carried on the chat stream's terminal ``error`` event, so a client can name
# this failure and act on it — a batch lot relaunches a task whose context
# overflowed — instead of only reading a sentence it would have to re-parse.
CONTEXT_OVERFLOW_EVENT_FLAG = "contextOverflow"


def another_attempt_may_help(exc: BaseException) -> bool:
    """Whether the failure a seam call raised says *ask the same thing again*.

    The seam owns this verdict because it owns the failure shapes -- and it is
    a decision on **data**, never on a sentence: the status is the
    :attr:`LLMRequestError.status` field, a transport failure is an exception
    *type*. Nothing outside this package may grow an opinion about an HTTP
    status (one LLM layer).

    Two rules:

    * **A refused call is retryable only for a status in
      :data:`TRANSIENT_STATUSES`.** Every other status is final -- notably
      ``400``, ``401``, ``403``, ``404`` and ``422``, which say the request
      itself is wrong: a revoked key or a renamed model must never be waited
      on.
    * **Anything not in the retryable set is final.** The set is written out
      positively, so an unrecognised exception -- a ``RuntimeError`` from a
      bug, a ``ValueError``, a cancellation -- answers ``False`` and today's
      error path runs: a feature that retries by default would eventually
      retry a bug.

    **The transport half is the whole ``httpx.TransportError`` subtree**, and
    the reason is the call shape: :func:`stream_completion` sends the request
    eagerly (``client.send(request, stream=True)``), so everything that can go
    wrong **before the response head arrives** raises out of the call itself --
    a refused or unresolvable host (``ConnectError``, ``NetworkError``), a
    deadline that expires in connect / write / pool (``ConnectTimeout``,
    ``WriteTimeout``, ``PoolTimeout``), a stalled read (``ReadTimeout``), and a
    socket or TLS break (``ProtocolError`` and its children). Naming the base
    covers all of them without enumerating leaves -- and nothing else the call
    can raise is one: ``InvalidURL``, a decoding failure and a cancellation are
    not ``TransportError``, so they stay final.

    Covering the subtree cannot reach a **mid-stream** failure: that one is
    raised while the caller iterates the returned :class:`ChatStream`, not from
    the call. Whoever asks this question asks it about the exception the *call*
    raised.
    """
    if isinstance(exc, LLMRequestError):
        return exc.status in TRANSIENT_STATUSES
    return isinstance(exc, httpx.TransportError)


def _v1_base(server_url: str) -> str:
    """The ``/v1`` root of a server URL, appended when it is not there yet.

    ``SERVER_URL`` usually already ends in ``/v1`` (it is the historical
    ``api_base``); a bare host gets it added. One rule for both builders below,
    so the two cannot drift.
    """
    url = server_url.strip().rstrip("/")
    if url.endswith("/v1"):
        return url
    return f"{url}/v1"


def chat_completions_url(server_url: str) -> str:
    """The chat-completions endpoint for a server URL."""
    return f"{_v1_base(server_url)}/chat/completions"


def models_url(server_url: str) -> str:
    """The OpenAI-compatible models listing for a server URL."""
    return f"{_v1_base(server_url)}/models"


def _timeout() -> httpx.Timeout:
    """The client timeout, read through ``constants`` at call time.

    A short connect timeout (a dead endpoint fails fast) and no read deadline:
    a slow model load must stay a slow first token, never surface as a
    truncated answer.
    """
    return httpx.Timeout(
        constants.CONNECT_TIMEOUT,
        read=constants.READ_TIMEOUT,
        write=constants.WRITE_TIMEOUT,
        pool=constants.POOL_TIMEOUT,
    )


def _headers(api_key: str) -> dict[str, str]:
    """The bearer header, sent even when the key is the placeholder.

    That is what the endpoint sees and accepts. The key never reaches a log
    line from here.
    """
    key = (api_key or "").strip() or constants.API_KEY_PLACEHOLDER
    return {"Authorization": f"Bearer {key}"}


def _error_message(response: httpx.Response) -> str:
    """What the upstream said, however it said it.

    An OpenAI-shaped ``{"error": {"message": ...}}`` body contributes its
    message; anything else contributes its raw text truncated to
    ``ERROR_BODY_LIMIT``. Never raises: a body that does not decode is exactly
    the case the truncation fallback covers.
    """
    try:
        raw = response.text
    except Exception:  # noqa: BLE001 — undecodable body: fall back to nothing
        raw = ""
    raw = (raw or "").strip()
    try:
        payload = json.loads(raw)
    except ValueError:
        payload = None
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict):
            message = error.get("message")
            if isinstance(message, str) and message.strip():
                return message.strip()
        elif isinstance(error, str) and error.strip():
            return error.strip()
    return raw[: constants.ERROR_BODY_LIMIT] or "(empty error body)"


def _request_error(response: httpx.Response, url: str) -> LLMRequestError:
    return LLMRequestError(
        status=response.status_code,
        message=_error_message(response),
        url=url,
    )


def _log_request(url: str, model: str, body: dict[str, Any]) -> None:
    """The request line and the JSON payload, when debug logging is on.

    The payload is the body as it goes out -- headers are not part of it, so
    the ``Authorization`` header and the key can never reach the log from
    here.
    """
    if not debug_enabled():
        return
    logger.debug("POST %s (model %s)", url, model)
    logger.debug("request payload: %s", json.dumps(body, default=str))


class ChatStream:
    """One streamed completion: an iterable of chunk dicts plus its end state.

    Iteration hands over the chunk dicts :mod:`llmkit.sse` parses and records
    as it yields (never before: the loop has not seen a chunk it did not
    yield). ``saw_finish_reason`` is a chunk-level fact only: a ``[DONE]``
    that arrives with no finish-reason chunk leaves it ``False``, so a stream
    the server cut still looks cut.

    The socket's own teardown is :meth:`close` -- response and client,
    idempotent, never raising (the cancel path calls it blind). Iteration that
    ends, exhausts or raises-through closes the client too, so a stream that
    dies mid-read never leaks its connection.
    """

    def __init__(self, client: httpx.Client, response: httpx.Response) -> None:
        self._client = client
        self._response = response
        self._closed = False
        self._finish_reason: str | None = None
        self._saw_finish_reason = False
        self._usage: dict[str, Any] | None = None

    @property
    def finish_reason(self) -> str | None:
        """The first non-null ``finish_reason`` any yielded chunk carried."""
        return self._finish_reason

    @property
    def saw_finish_reason(self) -> bool:
        """Whether any yielded chunk carried one (chunk-level only)."""
        return self._saw_finish_reason

    @property
    def usage(self) -> dict[str, Any] | None:
        """The last usage block any yielded chunk carried, if any."""
        return self._usage

    @property
    def closed(self) -> bool:
        """Whether the response and client have been torn down."""
        return self._closed

    def __iter__(self) -> Iterator[dict[str, Any]]:
        try:
            for chunk in iter_chunks(self._response.iter_lines()):
                self._record(chunk)
                yield chunk
        finally:
            self.close()

    def _record(self, chunk: dict[str, Any]) -> None:
        for choice in chunk.get("choices") or []:
            reason = choice.get("finish_reason") if isinstance(choice, dict) else None
            if reason and self._finish_reason is None:
                self._finish_reason = reason
                self._saw_finish_reason = True
        usage = chunk.get("usage")
        if usage:
            self._usage = usage

    def close(self) -> None:
        """Close response and client. Idempotent, never raises."""
        if self._closed:
            return
        self._closed = True
        # Both are broad on purpose: teardown must not mask the caller's error,
        # and ``suppress(Exception)`` would be the same swallow renamed.
        try:
            self._response.close()
        except Exception:  # noqa: BLE001, S110 — an abandoned body is not a failure
            pass
        finally:
            try:  # noqa: SIM105 — closing twice is harmless
                self._client.close()
            except Exception:  # noqa: BLE001, S110
                pass


def stream_completion(
    *,
    model: str,
    server_url: str,
    messages: list[dict],
    api_key: str = constants.API_KEY_PLACEHOLDER,
    sampling: dict[str, Any] | None = None,
    tools: list[dict[str, Any]] | None = None,
) -> ChatStream:
    """Start one streamed chat completion and return its :class:`ChatStream`.

    The body carries ``stream`` plus ``stream_options.include_usage``, the
    ``sampling`` dict merged in verbatim, and ``tools`` added **only when
    non-empty** -- no ``tools`` key at all rather than ``tools: []``. The
    ``messages`` are sanitized first (:mod:`llmkit.sanitize`), so no
    delimiter-wrapped control-token run reaches the prompt from any
    conversation path. A non-2xx answer raises :class:`LLMRequestError` before
    any chunk is handed over; the stream object owns the client and closes it.
    """
    url = chat_completions_url(server_url)
    body: dict[str, Any] = {
        "messages": sanitize_messages(messages),
        "model": model,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    if sampling:
        body.update(sampling)
    if tools:
        body["tools"] = tools
    _log_request(url, model, body)

    client = _client(_timeout())
    response: httpx.Response | None = None
    try:
        request = client.build_request(
            "POST", url, json=body, headers=_headers(api_key)
        )
        response = client.send(request, stream=True)
        if not response.is_success:
            response.read()  # the error body must be whole before it is read
            raise _request_error(response, url)
    except Exception:
        if response is not None:
            try:  # noqa: SIM105 — the caller's error wins, so this one is swallowed
                response.close()
            except Exception:  # noqa: BLE001, S110
                pass
        client.close()
        raise
    return ChatStream(client, response)


def chat_completion(
    *,
    model: str,
    server_url: str,
    messages: list[dict],
    api_key: str = constants.API_KEY_PLACEHOLDER,
    max_tokens: int | None = None,
    sampling: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """One non-streaming chat completion; returns the parsed body.

    The other shape of the same seam: no ``stream`` keys in the body, and
    ``max_tokens`` is a direct argument. The ``messages`` are sanitized on the
    way out exactly as the streaming shape does. Any non-2xx raises
    :class:`LLMRequestError` naming the status and the upstream message.
    """
    url = chat_completions_url(server_url)
    body: dict[str, Any] = {"messages": sanitize_messages(messages), "model": model}
    if max_tokens is not None:
        body["max_tokens"] = max_tokens
    if sampling:
        body.update(sampling)
    _log_request(url, model, body)

    with _client(_timeout()) as client:
        response = client.post(url, json=body, headers=_headers(api_key))
    if not response.is_success:
        raise _request_error(response, url)
    return response.json()
