"""The workspace a request is about: the field, the scope, the refusal."""

from typing import NoReturn

from fastapi import HTTPException, Query, Request, WebSocket

from src.core import messages
from src.core import workspace as workspace_seam
from src.core.messages import Refusal, render


def request_language(connection: Request) -> str | None:
    """The base language code the request asks for, or ``None`` for English.

    Read from the standard ``Accept-Language`` header — the one place the
    frontend says which language its interface is in — on every request, and
    never stored: the language accompanies each request. A language the backend
    does not ship answers ``None``, which renders English.

    **Requests only, never sockets**: a WebSocket handshake carries no
    ``Accept-Language`` a browser can be made to send, and the one a client
    injects breaks the upgrade (see :func:`src.api.routes.terminal.terminal_ws`).
    A socket's refusals are therefore always the reference language.
    """
    return messages.choose_language(
        connection.headers.get("accept-language"), messages.CATALOGUES
    )


#: The code a refusal renders into when a store refused with **no** code to
#: carry: a contract break is named, never answered with silence.
UNNAMED_KEY = "refusal.unnamed"


# --- the workspace of a request ------------------------------------------------

#: The one name the folder travels under, and the one place it is spelled. A
#: query parameter **everywhere**, including the routes that take a body: the
#: client then has one helper and the server one reader, and a folder whose name
#: is not latin-1 survives (a header would not). Nothing else carries it — not a
#: body field, not a header, not the address bar.
WORKSPACE_QUERY = "workspace"

#: The routes whose answer is the **installation's** and which therefore must
#: keep answering even while a tab's folder has gone away. Listed here so the
#: invariant is a fact of this module rather than of a habit, and asserted by
#: ``tests/test_workspace_seam.py``.
#:
#: The connector wizard's two reads are here because page 1's MCP list is
#: committed data and its header line says who the dialog runs as — both about
#: the install, neither about a folder, so a tab whose folder was deleted can
#: still open the wizard. Its scan and its two posts are workspace-scoped.
INSTALLATION_SCOPED_PATHS = (
    "/api/config",
    "/api/prompt-helpers",
    # The composer's enhance post: the draft is the user's own message and the
    # agent's connection is installation data, so no folder is read and a tab
    # whose folder has gone can still have its draft read back to it.
    "/api/prompt-enhance",
    "/api/servers",
    "/api/models",
    "/api/agents",
    "/api/preferences",
    "/api/wizard/catalogue",
    "/api/wizard/connection",
    # The folder picker's one level, and its Create gesture: both answer for
    # whatever absolute folder they are **named** — the named folder travels in
    # the body, never in the field — so a picker outlives the tab's folder, and
    # a tab whose own folder drew a refusal must still be able to browse to a
    # valid one and to make a folder inside it.
    "/api/workspace/browse",
    "/api/workspace/mkdir",
    # The tab's session mint: a tab asks at page load, before it may know which
    # folder it is on, and must still be able to ask when that folder has gone.
    "/api/session",
    # The sign-in route: it answers for the install's own credential, which has
    # no folder — and it must be reachable before any tab knows anything.
    "/api/login",
)


async def _workspace_scope(
    # ``Request``/``WebSocket`` annotated bare and defaulted to ``None``, so the
    # one dependency serves both kinds of connection. ``Optional[...]`` here is
    # **not** an option — it turns the parameter into a pydantic field and the
    # router refuses to build, which the terminal's WebSocket route would hit at
    # import.
    request: Request = None,  # type: ignore[assignment]
    websocket: WebSocket = None,  # type: ignore[assignment]
    workspace: str | None = Query(
        default=None, alias=WORKSPACE_QUERY, include_in_schema=False
    ),
):
    """Resolve the request's workspace and enter the seam's scope for it.

    The router's **one** dependency, so no route can forget the field or spell
    it. It resolves the raw text through :func:`src.core.workspace.resolve`,
    keeps all three answers on the connection's ``state``, and enters the scope
    for the request — cleared afterwards, whatever the route did, including a
    streaming reply whose worker thread inherited a *copy* of the context.

    It **never refuses**: a 422 belongs where a folder is actually needed
    (:func:`require_workspace`), because the installation-scoped routes above
    must answer even when the folder a tab named has been deleted; and an
    invalid value is a sentence the caller deserves verbatim, not a status.

    There is no default folder: no surface answers about a folder it was not
    given, so an empty, absent or unusable one draws the seam's own sentence.
    """
    connection = request if request is not None else websocket
    # A socket carries no language a browser can send, so it enters the
    # reference one — the refusals it renders are English (see
    # :func:`request_language`).
    language = request_language(request) if request is not None else None
    # Entered before anything below runs, so every refusal the core builds
    # during this request renders in the language the connection asked for.
    # The token *is* the reset: ``language_token()`` restores the outer answer.
    language_token = messages.enter_language(language)
    try:
        # The **boot read**: a tab that remembers no folder has nothing to name, so
        # ``GET /api/workspace`` with no field answers about the installation folder
        # — the folder a new tab lands on. It is the one route that may be asked
        # without a field, because it is how the client learns which folder to name
        # next. The answer is the same ``Workspace`` every other request gets, and
        # the scope is entered for it.
        if workspace is None and connection.url.path == "/api/workspace":
            workspace = workspace_seam.installation()
        connection.state.workspace_raw = workspace
        resolved, refusal = workspace_seam.resolve(workspace, language)
        connection.state.workspace_refusal = refusal
        if resolved is None:
            # Named, and refused: **no scope is entered**. Entering one for another
            # folder would be the substitution nothing may do, and a workspace-scoped
            # route cannot get past ``require_workspace`` to use it anyway. An
            # installation-scoped route answers with no scope, which is exactly what
            # it needs to keep working about a folder that has gone.
            yield None
            return
        # ``workspace`` is what ``require_workspace`` hands a route: the folder this
        # request is about. A folder that was named and refused never reaches here.
        connection.state.workspace = resolved
        with workspace_seam.scope(resolved.root):
            yield resolved
    finally:
        language_token()


def workspace_refusal(connection: Request | WebSocket) -> str | None:
    """The sentence the connection's field drew, or ``None`` when it was accepted.

    The one reader of the resolver's refusal, so the routes that answer with a
    *status* (:func:`require_workspace`) and the one that answers with a socket
    close (the terminal) cannot describe the same wrong folder differently. A
    request's sentence is in the language it asked for (see
    :func:`request_language`); a socket's is the reference language.
    """
    return getattr(connection.state, "workspace_refusal", None)


def refusal_detail(detail: object, connection: Request) -> object:
    """A core error's ``detail`` as the wire's: a refusal code renders here.

    The editor core carries its refusals as a :class:`Refusal` (see
    :class:`src.core.editorfs.policy.WorkspacePathError`); this is the one step
    that turns it back into words, in the language the request asked for. A
    detail that is already a sentence — the picker's, the session header's —
    goes through untouched.
    """
    if isinstance(detail, Refusal):
        return render(detail.key, detail.params, request_language(connection))
    return detail


def refusal_sentence(refusal: Refusal | None, connection: Request) -> str | None:
    """The sentence a code renders into in the connection's language.

    For the picker routes, which hold a **code** from the core so they can pick
    their status from the key: this is the only step that turns it back into
    words, in the language the request asked for.
    """
    if refusal is None:
        return None
    return render(refusal.key, refusal.params, request_language(connection))


def refusal_from(refusal: Refusal | None, connection: Request) -> NoReturn:
    """A refusal a store or a core handed up: 422, in the request's language.

    The core owns its sentences (the store's refusals ride on ``AppStoreError``
    as the refusal itself); the route chooses the status, which is 422 for a
    refused write.

    It **always raises**, ``None`` included: a store that refused with no code
    to render is a contract break, and answering nothing would let the caller
    fall through to a reply about a write that never happened. An empty refusal
    is therefore named here rather than silenced.
    """
    raise HTTPException(
        status_code=422,
        detail=render(
            refusal.key if refusal is not None else UNNAMED_KEY,
            refusal.params if refusal is not None else {},
            request_language(connection),
        ),
    )


def require_workspace(connection: Request | WebSocket) -> workspace_seam.Workspace:
    """The resolved workspace of this request, or the refusal as a 422.

    Called by every **workspace-scoped** route and by no installation-scoped one.
    The sentence is the seam's — built once, in
    :func:`src.core.workspace.resolve`, in the request's language — and the
    status is this layer's choice, which is why the seam answers sentences and
    never statuses.

    It never substitutes a folder for the one that was refused: a caller that
    gets an exception has no answer at all, which is the point.
    """
    refusal = workspace_refusal(connection)
    if refusal:
        raise HTTPException(
            status_code=422,
            detail=refusal,
        )
    return connection.state.workspace

