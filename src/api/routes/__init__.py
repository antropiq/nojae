"""REST + SSE endpoints for the WorkBench and the Editor.

This module is the **assembly**: it owns the one parent router — the prefix and
the one dependency every route runs inside — and includes the domain routers in
it. It also re-exports the seam, the state, the request models and the turn
helpers, so ``src.api.routes`` stays the module the tests import.

``agent_modes``, ``appdb`` and ``httpx`` are the ones a patch is read *off*
(``routes.appdb``, ``routes.agent_modes``, ``routes.httpx``), so they travel with
the package, not just the names defined in it.
"""

import httpx
from fastapi import APIRouter, Depends

from src.api.routes.agents import router as agents_router
from src.api.routes.background_lot import router as background_lot_router
from src.api.routes.batch import router as batch_router
from src.api.routes.chat import router as chat_router
from src.api.routes.config import router as config_router
from src.api.routes.connection import router as connection_router
from src.api.routes.fs import router as fs_router
from src.api.routes.hubs import router as hubs_router
from src.api.routes.inputs import (
    MAX_CHAT_IMAGE_BYTES,
    REASONING_LEVELS,
    SAMPLER_RANGES,
    AgentCreateIn,
    AgentDeleteIn,
    AgentFieldsMixin,
    AgentUpdateIn,
    ChatContentPart,
    ChatImageUrl,
    ChatIn,
    ChatMessage,
    FileCreateIn,
    FileMoveBatchIn,
    FileRenameIn,
    FileSaveIn,
    LspIn,
    LspQueryIn,
    McpIn,
    ModelCreateIn,
    ModelDeleteIn,
    ModelUpdateIn,
    PromptHelperCreateIn,
    PromptHelperDeleteIn,
    PromptHelperFields,
    PromptHelperUpdateIn,
    SamplerFieldsMixin,
    ServerCreateIn,
    ServerDeleteIn,
    ServerIn,
    ServerUpdateIn,
    SettingsFieldsMixin,
    WizardPrepareIn,
    WizardProposeIn,
    _model_columns,
    _sampler_range_sentence,
)
from src.api.routes.interaction import router as interaction_router
from src.api.routes.planner import router as planner_router
from src.api.routes.preferences import router as preferences_router
from src.api.routes.prompt_helpers import router as prompt_helpers_router
from src.api.routes.recall import router as recall_router

# -- what this package re-exports -------------------------------------------
from src.api.routes.seam import (
    INSTALLATION_SCOPED_PATHS,
    WORKSPACE_QUERY,
    _workspace_scope,
    require_workspace,
    workspace_refusal,
)
from src.api.routes.session import (
    SESSION_HEADER,
    require_session_id,
)
from src.api.routes.session import router as session_router
from src.api.routes.state import (
    ChatHandle,
    LotMode,
    _arm_chat_handle,
    _chat_reply_handle,
    _chat_streaming_on,
    _claim_lot,
    _clear_chat_handle,
    _drop_chat_task,
    _hold_chat_task,
    _lot_mode_of,
    _release_lot,
    _renew_lot,
    workspace_is_busy,
)
from src.api.routes.terminal import router as terminal_router
from src.api.routes.turn import (
    LSP_TOOL_TIMEOUT,
    MCP_TOOL_NAMES_KWARG,
    _active_connector_ids,
    _active_server_ids,
    _allowed_server_ids,
    _chat_tool_kwargs,
    _context_window,
    _lsp_tool_kwargs,
    _mcp_tool_kwargs,
    _model_ids,
    turn_can_ask_user,
    turn_can_open_a_file,
)
from src.api.routes.wizard import router as wizard_router
from src.api.routes.workspace import router as workspace_router
from src.core import agent_modes, appdb


def build_router() -> APIRouter:
    """Create the API router."""
    # The router's **one** dependency: every route under this prefix resolves the
    # ``workspace`` field of its request and answers inside that scope, so no
    # route can forget the field, spell its name, or enter the scope itself — not
    # even the terminal's WebSocket, which carries it in its query string.
    # Refusing is :func:`require_workspace`'s job, not this one's.
    router = APIRouter(prefix="/api", dependencies=[Depends(_workspace_scope)])

    # The settings store's own routes: the app bar's connection read, the
    # prompt-helper bullets, the servers and models, the agents, and the
    # language preference. Then the Editor's: its file surface, the workspace
    # read, its terminal, the two batch reads and the Planner's two reads. Then
    # the workspace's own tools, the connector wizard, the composer's buffer
    # read, the chat turn, and the click that answers a question it parked on.
    router.include_router(config_router)
    router.include_router(prompt_helpers_router)
    router.include_router(connection_router)
    router.include_router(preferences_router)
    router.include_router(agents_router)
    router.include_router(fs_router)
    router.include_router(workspace_router)
    router.include_router(terminal_router)
    router.include_router(batch_router)
    router.include_router(planner_router)
    router.include_router(background_lot_router)
    router.include_router(hubs_router)
    router.include_router(wizard_router)
    router.include_router(recall_router)
    router.include_router(chat_router)
    router.include_router(interaction_router)
    router.include_router(session_router)

    return router
