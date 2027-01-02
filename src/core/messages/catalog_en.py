"""The English catalogue — the reference wording every translation follows.

One sentence per refusal key. Values stay exactly as the refusals were written
before cataloguing: routes must not regress a message to different English.
"""

CATALOG: dict[str, str] = {
    # --- the workspace seam -------------------------------------------------
    "workspace.empty": "Working location must not be empty",
    "workspace.not_absolute": "Working location must be an absolute path: {path}",
    "workspace.not_a_directory": "Working location is not an existing directory: {path}",
    "workspace.denied": "Working location is on the deny-list: {path}",
    # --- the folder picker's browse step ------------------------------------
    "browse.empty": "Working location must not be empty",
    "browse.not_absolute": "Folder must be an absolute path: {path}",
    "browse.is_a_file": "Path is a file, not a directory: {path}",
    "browse.not_found": "Directory does not exist: {path}",
    "browse.denied": "Working location is on the deny-list: {path}",
    "browse.unreadable": "Directory cannot be read: {error}",
    # --- the folder picker's create step ------------------------------------
    "mkdir.not_a_name": "Folder name must be a single name, not a path: {name}",
    "mkdir.hidden_name": "Folder name must not start with a dot: {name}",
    "mkdir.exists": "Folder already exists: {name}",
    "mkdir.failed": "Folder cannot be created: {error}",
    # --- the servers and models catalogue ----------------------------------
    "models.empty_url": "No server URL provided",
    "models.bad_scheme": "Server URL must start with http:// or https://",
    "models.fetch_failed": "Could not fetch models from {url}: {error}",
    "servers.duplicate_name": (
        "name: a server named {name!r} already exists — server names are how "
        "the dialog tells them apart."
    ),
    "models.duplicate_name": (
        "name: {server!r} already has a model named {name!r} — a model is "
        "chosen from its own server's list."
    ),
    "servers.row_missing": (
        "no row with id {id} — it cannot be {what}; reload the servers."
    ),
    "models.server_missing": (
        "no server with id {id} — a model belongs to one; reload the servers."
    ),
    "models.row_missing": (
        "no model with id {id} — it cannot be saved; reload the servers."
    ),
    "models.none_configured": "No models configured (ENDPOINT)",
    # --- the agent's connection ---------------------------------------------
    "agents.unknown_mode": "Unknown agent mode {mode!r}. Available: {available}",
    "agents.no_model": (
        "Agent {who} has no model to run with. Please assign a model in the "
        "Agent modes dialog."
    ),
    "agents.model_row_missing": (
        "Agent {who} has no model to run with: the model it names is not in "
        "nojae's settings store at {path}. Please assign a model in the Agent "
        "modes dialog."
    ),
    "agents.server_row_missing": (
        "Agent {who} has no model to run with: the model it names ({model!r}) "
        "belongs to a server that is not in nojae's settings store at {path}."
    ),
    # --- the connector wizard ------------------------------------------------
    "wizard.unknown_mode": (
        "agentMode: unknown agent mode {mode!r}. Available: {available}"
    ),
    "wizard.unknown_family": (
        "family: unknown wizard family {family!r} — expected one of "
        "{expected}"
    ),
    "wizard.unknown_entry": (
        "candidate: unknown catalogue entry {entry!r} — {reason}"
    ),
    "wizard.reserved_id": (
        "candidate: the id {entry!r} belongs to the app — Nojaé defines this "
        "connector itself, so choose another id."
    ),
    # --- the agents dialog ----------------------------------------------------
    "agents.row_missing": (
        "no agent with id {id!r} — it cannot be {what}; reload the agents."
    ),
    "agents.duplicate_id": (
        "id: an agent with the id {id!r} already exists — the id is derived "
        "from the label, so pick another label."
    ),
    "agents.duplicate_label": (
        "label: an agent labelled {label!r} already exists — the id is derived "
        "from the label, so this would collide with the existing agent {id!r}."
    ),
    "agents.readonly_write": (
        "Cannot change agent {id!r}. This agent is nojae's own: its fields "
        "cannot be edited or deleted. Its model is the one thing you can set."
    ),
    "agents.built_in_delete": (
        "Cannot delete agent {id!r}. This agent is one of nojae's own and "
        "cannot be deleted — you can edit it instead."
    ),
    # --- the settings store: the one sentence that names an unusable store -------
    "appdb.open_failed": "nojae's settings store at {path} cannot be opened ({error}).",
    "appdb.use_failed": "nojae's settings store at {path} cannot be used ({error}).",
    "appdb.read_failed": "nojae's settings store at {path} cannot be read ({error}).",
    "appdb.write_failed": (
        "nojae's settings store at {path} could not be written ({error})."
    ),
    "appdb.not_a_database": (
        "nojae's settings store at {path} is not a usable database ({error})."
    ),
    "appdb.newer_schema": (
        "nojae's settings store at {path} was written by a newer version of "
        "nojae (schema level {found}, this app knows {known}); nothing was read "
        "or changed."
    ),
    "appdb.create_failed": "nojae's settings store at {path} cannot be created ({error}).",
    "appdb.open_for_write_failed": (
        "nojae's settings store at {path} could not be opened for writing ({error})."
    ),
    "appdb.no_upgrade_path": (
        "nojae's settings store at {path} is at schema level {level}, which this "
        "app has no upgrade path for (it knows {known}); nothing was changed."
    ),
    "appdb.migrate_failed": (
        "nojae's settings store at {path} could not be brought from schema level "
        "{found} to {known} ({error})."
    ),
    "appdb.seed_failed": "nojae's settings store at {path} could not be seeded ({error}).",
    # --- the planning store: workspace, documents, lots --------------------------
    "planning.workspace_unknown": (
        "Nothing has been planned in {folder} yet, so there is nothing to list."
    ),
    "planning.status_unknown": (
        "status: unknown document status {status!r} — expected one of {expected}"
    ),
    "planning.documentation_unknown": (
        "No documentation {what} in {folder}. Available: {available}"
    ),
    "planning.title_empty": "title: a documentation needs a title",
    "planning.title_too_long": "title: longer than the {cap}-character cap",
    "planning.body_too_large": (
        "content: {size} bytes, over the {cap}-byte cap a documentation loads"
    ),
    "planning.title_taken": (
        "title: {folder} already has a documentation titled {title!r} — titles "
        "are how a document is addressed, so this one would be ambiguous."
    ),
    "planning.task_unknown": "No task {what} in {folder}.",
    "planning.documentation_move_refused": (
        "A documentation cannot go from {current} to {requested} here."
    ),
    "planning.task_move_refused": "A task cannot go from {current} to {requested}.",
    "planning.row_moved": (
        "the {what} changed while the write was in flight; reload and try again"
    ),
    "planning.remarks_too_large": (
        "the remark would make {size} bytes, over the {cap}-byte cap on a task's remarks"
    ),
    "planning.history_too_large": (
        "the captured thread is {size} bytes, over the {cap}-byte cap"
    ),
    "planning.history_unreadable": (
        "the drafting thread of {title} cannot be read, so there is nothing"
        " to read from it"
    ),
    # --- the Planner's archive write --------------------------------------------
    "planner.archive_missing": "documentation: the archive needs the specification's id",
    "planner.archive_connector_off": (
        "The planner connector is switched off for this workspace, so nothing was"
        " archived. Switch it on in Settings to archive a specification."
    ),
    "planner.archive_connector_unreachable": (
        "The planner connector is not answering in this workspace, so nothing was"
        " archived."
    ),
    # --- the agents form: the core's rule, in the field's own words --------------
    "agents.id_problem": "id must be a non-empty string",
    "agents.label_problem": "label must not be empty",
    "agents.persona_problem": "the persona is invalid",
    "agents.iteration_problem": "the tool-iteration cap is invalid",
    # --- the prompt-helper bullets ----------------------------------------------
    "helpers.row_missing": (
        "no prompt helper with id {id} — it cannot be {what}; reload the "
        "bullets."
    ),
    # --- the refusal a store raises with no code to render ----------------------
    "refusal.unnamed": "The request was refused",
    # --- the sign-in gate --------------------------------------------------------
    "auth.invalid_credentials": "Invalid credentials",
    # --- the run's own restart verb ----------------------------------------------
    "restart.not_console_boot": (
        "This run was not started with the nojae command, so its flags cannot be "
        "carried back. Restart it from your console."
    ),
    # --- the MCP and LSP hubs --------------------------------------------------
    "hubs.ceiling": (
        "Too many workspaces are open at once: nojae keeps at most {limit} "
        "alive, and these are the live ones — {live}.{counted} Point another "
        "tab away from one of them, or wait for an idle one to be let go."
    ),
    "hubs.chat_streaming": (
        "Cannot {action}: {root} has a chat reply streaming in it"
    ),
    "hubs.mcp.unknown_connector": "Unknown MCP connectors: {names}",
    "hubs.lsp.unknown_server": "Unknown LSP servers: {names}",
    "hubs.lsp.no_log": "No LSP log available",
    # --- the batch lots ---------------------------------------------------------
    "batches.chat_busy": (
        "Cannot start a chat reply: this tab already has a chat reply "
        "streaming on {root}"
    ),
    "batches.tab_streaming": (
        "Cannot start a batch in background: this tab has a chat reply "
        "streaming on {root}"
    ),
    "batches.lot_busy": (
        "Cannot start a batch lot: {root} already has a batch lot running in "
        "{holder} mode"
    ),
    "batches.background_busy": (
        "A batch is already running in background on this workspace"
    ),
    "batches.needs_mcp_agent": (
        "Batch mode needs the agent {label!r} to have MCP tools — it has "
        "none, so a task could neither edit the project nor mark itself done"
    ),
    "batches.needs_connectors": (
        "Batch mode needs the MCP connectors {names} — activate them "
        "(Settings -> MCP) and tick them for this conversation, then launch "
        "again"
    ),
    "batches.documentation_not_taskified": (
        "{title!r} is {status}, not taskified, so it holds no lot to run — have "
        "the Todo builder turn the locked specification into a lot, then launch "
        "it"
    ),
    "batches.lot_without_ready_task": (
        "{title!r} has no ready task left to run — set the tasks you want run "
        "back to ready, or have the Todo builder write a new lot for it"
    ),
    "batches.documentation_missing": (
        "documentation: the read needs the documentation's id — pick a lot from "
        "the list"
    ),
    "batches.runner_missing": (
        "a task lot runs as nojae's own Task runner agent ({mode!r}) and nothing "
        "else, and that agent is not in the settings store"
    ),
    # --- the background lot's frozen pins ---------------------------------------
    "pins.connection": "Agent {who} cannot run a task turn: {error}",
    # --- the tab's session header --------------------------------------------------
    "session.id_required": (
        "{header}: a request must name the tab's session as a UUID — read one "
        "from GET /api/session"
    ),
    # --- the chat turn --------------------------------------------------------------
    "chat.no_reply": "No chat reply is streaming on {root}",
    "chat.answer.none_pending": "No question is waiting for an answer on {root}",
    "chat.answer.other_question": (
        "The question waiting on {root} is not the one you just answered"
    ),
    "chat.answer.already_answered": (
        "The question waiting on {root} has already been answered or dismissed"
    ),
    # --- the composer's enhance ask ---------------------------------------------------
    "prompt.empty_draft": "There is no message to enhance: write something first",
    # --- the editor's file surface: the path locks ------------------------------------
    "editor.nul_byte": "Path must not contain a NUL byte",
    "editor.qualified": (
        "Path must be relative to the workspace: {path!r} — {reason} "
        "(workspace {root})"
    ),
    "editor.qualified.unc": "it is a UNC share root",
    "editor.qualified.absolute": (
        "it is an absolute path, rooted at the machine rather than here"
    ),
    "editor.qualified.drive": "it names a drive ({drive}), not the workspace",
    "editor.qualified.drive_relative": (
        "it names a drive ({drive}), not the workspace "
        "(a drive-relative path)"
    ),
    "editor.home": (
        "Path must be relative to the workspace: {path} — a leading '~' is "
        "a home directory the workspace does not own, and it is not expanded "
        "(workspace {root})"
    ),
    "editor.parent_traversal": "Path must not contain '..': {path}",
    "editor.outside": (
        "Path is outside the working location: {path} (workspace {root})"
    ),
    "editor.policy_denied": "Working location is on the deny-list: {path}",
    # --- the editor's file surface: the policy refusals --------------------------------
    "editor.policy_refusal": (
        "Refused by {level}: {pattern} ({mode}){tail}"
    ),
    "editor.policy_refusal.subtree": (
        "Refused by {level}: {pattern} ({mode}) — {tail} — inside {folder}"
    ),
    "editor.policy.level.app": "nojae's own rules for this workspace",
    "editor.policy.level.workspace": "the workspace policy",
    "editor.policy.mode.read_write": "read-write",
    "editor.policy.mode.read_only": "read-only",
    "editor.policy.mode.hidden": "hidden",
    "editor.policy.tail.ro": "nothing under it may change",
    "editor.policy.file_blocked": (
        "The workspace policy did not load, so nothing in this workspace can "
        "be changed until it does: {detail}"
    ),
    # --- the editor's file surface: the tree and the paths ------------------------------
    "editor.path_is_a_file": "Path is a file, not a directory: {path}",
    "editor.no_such_directory": "Directory does not exist: {path}",
    "editor.path_does_not_exist": "Path does not exist: {path}",
    "editor.path_is_a_directory": "Path is a directory, not a file: {path}",
    "editor.path_not_a_regular_file": "Path is not a regular file: {path}",
    "editor.file_cap": (
        "File is {size} bytes, over the {cap}-byte cap the editor loads"
    ),
    "editor.file_unreadable": "File cannot be read: {error}",
    "editor.image_extension": (
        "Not a servable image extension: {path} — this route serves web "
        "image files only"
    ),
    "editor.image_cap": (
        "Image is {size} bytes, over the {cap}-byte image cap"
    ),
    "editor.buffer_cap": (
        "Buffer is {size} bytes, over the {cap}-byte cap the editor writes"
    ),
    "editor.save_conflict": (
        "{path} changed on disk since it was read "
        "(disk {disk}, buffer {buffer})"
    ),
    "editor.name_needs_workspace": (
        "A new file or folder needs a name inside the workspace"
    ),
    "editor.parent_is_a_file": "Parent path is a file, not a folder: {path}",
    "editor.parent_missing": "Parent folder does not exist: {path}",
    "editor.create_permission": "Cannot create {path}: {error}",
    "editor.rename_root": "The working location itself cannot be renamed",
    "editor.rename_symlink": (
        "Path is a symbolic link, not a file to rename: {path} (its target "
        "may be outside the working location, and renaming the link would "
        "move it without moving what it points at)"
    ),
    "editor.rename_same_path": "Source and target are the same path",
    "editor.move_into_itself": (
        "Cannot move {frm} inside itself: {to} is under it"
    ),
    "editor.path_exists": (
        "{path} already exists ({kind}), and a create never replaces it"
    ),
    "editor.exists_kind.dir": "a folder",
    "editor.exists_kind.file": "a file",
    "editor.move_cross_device": (
        "Cannot move {frm} to {to}: they are on different filesystems, and "
        "a copy-then-delete would not be atomic"
    ),
    "editor.move_needs_files": "A move needs at least one file",
    "editor.move_cap": (
        "A move names at most {cap} files at once, and this names {count}"
    ),
    "editor.move_root": "The working location itself cannot be moved",
    "editor.move_folder_source": (
        "Path is a folder, not a file to move: {path} (a batch moves files "
        "into one folder; moving a whole tree is what Rename does)"
    ),
    "editor.move_symlink": (
        "Path is a symbolic link, not a file to rename: {path} (its target "
        "may be outside the working location, and renaming the link would "
        "move it without moving what it points at)"
    ),
    "editor.move_two_to_one": (
        "Two moved files would land on the same name: {first} and {second} "
        "both to {to}"
    ),
    "editor.delete_root": "The working location itself cannot be deleted",
    "editor.delete_symlink": (
        "Path is a symbolic link, not a file to delete: {path} (its target "
        "may be outside the working location, and moving the link to the "
        "trash would break it)"
    ),
    "editor.subtree_uncheckable": (
        "Cannot check the subtree under {folder}: {path}"
    ),
    "editor.subtree_outside": (
        "Path is outside the working location: {path} (a link under "
        "{folder}) — no policy can vouch for it"
    ),
    # --- the workspace search -----------------------------------------------------------
    "search.empty_query": "Search query must not be empty",
    # --- the editor's git queries ---------------------------------------------------------
    "editor.git.unavailable": "git is not available, so file status cannot be reported",
    "editor.git.timed_out": "git timed out after {seconds}s",
    "editor.git.status_failed": "git status failed: {error}",
    "editor.git.not_a_repository": "The working location is not a git repository",
    # --- the terminal ---------------------------------------------------------------------
    "terminal.no_hub": "Terminal unavailable",
    "terminal.origin_refused": "Origin refused: {origin}",
    "terminal.no_driver": (
        "The terminal has no pseudo-console driver available "
        "(on Windows: install the 'windows' extra, pywinpty)"
    ),
    "terminal.capacity": "Too many terminal sessions (cap {cap})",
    "terminal.session_cap": (
        "Too many terminal sessions ({count} of {cap}); close one before "
        "opening another"
    ),
    "terminal.spawn_failed": "Could not spawn shell",
    "terminal.configured_shell": (
        "the configured shell is not usable on Windows: "
        "{key}='{value}' {why}. Set it to a full Windows path (a "
        "drive-qualified one such as C:\\Program Files\\Git\\bin\\bash.exe), "
        "or leave it unset to use Git Bash."
    ),
    "terminal.no_shell": (
        "the terminal found no shell to run: {key} is not set, `git` was not "
        "on PATH, none of the Git install candidates ({searched}) carries "
        "usr\\bin\\ls.exe, and {override} names no usable install. This pane "
        "runs Git Bash; install Git for Windows, point {override} at its "
        "install root, or set {key} to a drive-qualified shell path. cmd.exe "
        "and pwsh/powershell are not started here."
    ),
}