"""The workspace-picking surface: the tab's folder, and the picker's one level.

It reports and seeds nothing: a folder someone only meant to browse is left
exactly as it was, and its tools are read from the pool, never admitted.
"""

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.hubs import _hub_pool, _lsp_payload, _mcp_payload, _read_hub_set
from src.api.routes.inputs import WorkspaceMkdirIn
from src.api.routes.seam import refusal_sentence, require_workspace
from src.core import workspace as workspace_seam
from src.core.editorfs import policy_seed
from src.core.lsphub import lsp_settings_file_state, lsp_settings_template_state
from src.core.mcphub import mcp_settings_file_state

router = APIRouter()


def _policy_block(root: str) -> dict[str, Any]:
    """What the workspace's policy file looks like, **read-only**.

    The pool seeds a default ``.nojae/read-write-policy.json`` when it admits
    a folder, so this reader must not write one: the app bar reads a folder
    far more often than the pool admits it, and a read that leaves a folder
    in someone's project is the mistake the seeding rules forbid. ``state``
    is ``existing`` / ``absent`` / ``failed`` here, and the app bar leaves
    ``absent`` as the plain fact it is.

    ``root`` is the folder being reported on, spelled by the caller.
    """
    return policy_seed.policy_file_state(root)


def _mcp_settings_block(root: str) -> dict[str, Any]:
    """What the workspace's MCP declaration file looks like, **read-only**.

    A reserved-folder reader: the file is written by the first switch recorded,
    so a GET reports it instead of leaving one behind. ``absent`` is the normal
    state of a workspace that has declared nothing — not a failed write, and not
    damage — and the app's own connectors run there all the same. ``unreadable``
    is the damage, with the sentence saying what is wrong.
    """
    return mcp_settings_file_state(root)


def _lsp_settings_block(root: str) -> dict[str, Any]:
    """What the workspace's LSP declaration file looks like, **read-only**.

    The declaration is hand-written — only its *template* is seeded (its
    entries are per-machine) — so this report is the panel's way to say
    "no language servers declared yet" and point at the template.
    """
    return lsp_settings_file_state(root)


def _lsp_template_block(root: str) -> dict[str, Any]:
    """What the workspace's LSP template file looks like, **read-only**.

    A reserved-folder reader: the template seed runs at admission, so a GET
    reports the file instead of leaving one behind. ``absent`` is a plain
    fact — the example is still committed, the workspace just lost the
    copy-me shortcut.
    """
    return lsp_settings_template_state(root)


@router.get("/workspace")
def get_workspace(request: Request) -> dict[str, Any]:
    """Report **one workspace**: the folder, and the four reserved files in it.

    The app bar's only read of a folder, and the one the tab's field asks
    before adopting what it typed. Two tabs on two folders each see their own
    policy and their own declarations. It is a **read**: it validates and
    reports, and seeds nothing — a folder someone only meant to browse is
    left as it was.

    ``{"workspace", "default", "policy", "mcpSettings", "lspSettings",
    "lspSettingsTemplate", "hubs"}``: ``workspace`` is the resolved root,
    ``default`` the installation folder a new tab lands on, the four blocks
    the reserved folder's read-only state, and ``hubs`` the pool's answer
    about this folder — the two hub payloads of **this workspace's** own set
    plus :meth:`src.core.hubpool.HubPool.summary`.

    The hub half is a **read of the pool, not an admission**: this route is
    asked far more often than a folder is admitted, and admission seeds a
    reserved folder and starts processes. A folder whose tools are not alive
    is therefore answered with an empty catalogue and ``installed: false`` —
    a different answer from the ceiling's sentence, and the two must not be
    merged. The panel routes themselves do admit, which is where a returning
    tab's tools come back visibly.

    A folder that cannot be a workspace answers 422 with the seam's sentence
    and nothing else: no answer here is ever about a *different* folder. A
    folder the pool cannot admit answers 429 with the pool's sentence, from
    here as from the hub routes.
    """
    resolved = require_workspace(request)
    root = resolved.root
    hub_set, built = _read_hub_set(request)
    return {
        "workspace": root,
        "default": workspace_seam.installation(),
        "policy": _policy_block(root),
        "mcpSettings": _mcp_settings_block(root),
        "lspSettings": _lsp_settings_block(root),
        "lspSettingsTemplate": _lsp_template_block(root),
        "hubs": {
            "mcp": _mcp_payload(hub_set.mcp if hub_set else None, built),
            "lsp": _lsp_payload(hub_set.lsp if hub_set else None, built),
            "pool": _hub_pool(request).summary(),
        },
    }


@router.get("/workspace/browse")
def browse_workspace_folder(request: Request, folder: str) -> dict[str, Any]:
    """The **immediate sub-folders** of one absolute folder, for the picker.

    Installation-scoped: the picker answers for **any** folder it is named, so
    this route never calls :func:`require_workspace` — a tab whose own folder
    drew a refusal must still be able to browse to a valid one. All the rules
    live in :func:`src.core.workspace.list_subfolders` (one level per call,
    folders only, dot-folders pruned, the restricted-path rules enforced at the
    browse step); this route only turns the core's refusal **code** into its
    status: 422 for a name that is not absolute, 404 for a path that is a file
    or is not there, 422 for a denied one. It is a **read**: it reports and
    changes nothing, for any folder, including one only meant to look at.
    """
    payload, refusal = workspace_seam.list_subfolders(folder)
    if payload is None:
        assert refusal is not None
        # The status follows the **key**, so it never depends on the language.
        status = (
            404
            if refusal.key
            in (workspace_seam.BROWSE_IS_A_FILE_KEY, workspace_seam.BROWSE_NOT_FOUND_KEY)
            else 422
        )
        raise HTTPException(
            status_code=status, detail=refusal_sentence(refusal, request)
        )
    return payload


@router.post("/workspace/mkdir")
def create_workspace_folder(request: Request, body: WorkspaceMkdirIn) -> dict[str, Any]:
    """One new sub-folder inside a browsed folder, for the picker.

    Installation-scoped like the browse read: the folder is named by the caller,
    never by the tab's own. All the rules live in
    :func:`src.core.workspace.create_subfolder` — the parent answers the browse
    step's refusals, the name must be one plain name, and an occupied name is
    refused rather than overwritten. 409 for an occupied name, 422 for any other
    refusal, carrying the core's sentence — in the request's language.
    """
    payload, refusal = workspace_seam.create_subfolder(body.folder, body.name)
    if payload is None:
        assert refusal is not None
        # The statuses follow the **key**, so they never depend on the language.
        if refusal.key == workspace_seam.MKDIR_EXISTS_KEY:
            status = 409
        elif refusal.key in (
            workspace_seam.BROWSE_IS_A_FILE_KEY,
            workspace_seam.BROWSE_NOT_FOUND_KEY,
        ):
            status = 404
        else:
            status = 422
        raise HTTPException(
            status_code=status, detail=refusal_sentence(refusal, request)
        )
    return payload
