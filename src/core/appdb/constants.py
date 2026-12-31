"""The store's module attributes: the file's name, the schema, and the level gate.

They are plain module attributes so a test can move a lookup by patching the
façade, and the schema text lives here and nowhere else.
"""

import sys
from pathlib import Path

# The planning tables' DDL is read from ``mcp_connectors/planning_shared`` — a
# module outside ``src`` so the stdio connectors can read it too — because a
# second copy of the text is how a create and an upgrade stop agreeing.
try:
    from mcp_connectors import planning_shared
except ImportError:  # pragma: no cover - depends on how the app is started
    _root = str(Path(__file__).resolve().parents[3])
    if _root not in sys.path:
        sys.path.insert(0, _root)
    from mcp_connectors import planning_shared  # type: ignore[no-redef]

# -- the constants (module attributes, patchable) -------------------------------

#: The database file's name, at the install root. A module attribute so a test can
#: move the lookup — the repo's ``mcphub.constants`` convention.
DB_FILENAME = "nojae.db"

#: The env var that puts this process in **test mode**: with it truthy the app
#: never opens the install's own ``nojae.db``, creating a temporary store instead
#: and materialising the e2e suite's flat connection fixture into it as rows, so a
#: suite run cannot read — and must not write — the developer's configured
#: servers, agents and key. Read **per call**, so a test can flip it without
#: reloading this module.
TEST_SETTINGS_KEY = "NOJAE_TEST_SETTINGS"

#: The prefix of the throw-away install root test mode lives on. One directory
#: per process, made on first use and kept: the store's path has to answer the
#: same thing to every thread and every read for as long as the process runs,
#: which a fresh ``mkdtemp`` per call would not.
TEST_ROOT_PREFIX = "nojae-test-store-"

#: The WAL sidecars SQLite creates beside it. They hold committed bytes and the
#: write-ahead index, so they are part of the store: hidden from every file
#: surface and gitignored with the file itself.
WAL_SIDECAR_SUFFIXES: tuple[str, ...] = ("-wal", "-shm")

#: The schema level this app understands. ``PRAGMA user_version`` holds it.
#:
#: Bump it **only** together with an entry in :data:`UPGRADES` below: a file at
#: a level with no step leading out of it is a file boot refuses to touch.
SCHEMA_VERSION = 5

#: How long a writer waits for the lock before giving up, in milliseconds. The
#: writer-writer case is two browser tabs saving; a settings save is
#: milliseconds of work, so this is generous rather than slow.
BUSY_TIMEOUT_MS = 5000

#: The schema, in creation order, at :data:`SCHEMA_VERSION`: nine tables and no
#: key/value bag.
#:
#: What each constraint is for, because each one is a rule the UI relies on:
#:
#: * ``servers.name`` unique — the dialog lists servers by name; two "Local"
#:   entries are unresolvable to a human.
#: * ``models`` unique per ``(server_id, name)`` — a model is chosen from its
#:   server's own list; a duplicate under the same server is a mistake.
#: * ``models.server_id`` ``ON DELETE CASCADE`` — the models under a deleted
#:   server are meaningless, and an orphan row is one the dialog cannot render.
#: * ``agents.model_id`` ``ON DELETE SET NULL`` — deleting a model must not
#:   delete the persona; the agent becomes unrunnable until it is given another
#:   model, which is the narrower damage.
#: * ``agents.id`` is the slug, not a surrogate — a chat payload and every saved
#:   session file on disk carry that value today, so keeping it stable keeps
#:   them resolvable.
#: * ``agents.label`` unique — the dialog creates an agent *by label* and
#:   derives the id from it; a duplicate is refused, never silently renumbered.
#: * the six nullable samplers — an absent sampler is omitted from the request
#:   body, as "member absent means" works today. ``0`` and "not set" are
#:   different values, so these columns carry **no default**: a NOT NULL or a
#:   ``DEFAULT 0`` would collapse the two.
#: * ``prompt_helpers`` has no count constraint — the row count is the user's
#:   business.
#: * ``sent_messages`` unique per ``(workspace_id, text)`` — one workspace holds
#:   one copy of a text, so a message said twice is one entry and the entry it
#:   already holds is not moved. This is the load-bearing constraint of the
#:   table: the insert that duplicates is ignored, and an ignored insert cannot
#:   reorder what is there.
#: * ``sent_messages.workspace_id`` ``ON DELETE CASCADE`` — a workspace's
#:   entries go with it, so no row is left that the reader cannot render.
#: * ``sent_messages.id`` is the order of first appearance — the walk and the
#:   trim both order on it, never on ``created_at``, which a flush's rows can
#:   share to the second.
#:
#: The last three tables and the two indexes are the planning store's, and their
#: text is :data:`planning_shared.PLANNING_SCHEMA_STATEMENTS` rather than a copy
#: here: the app and the stdio connectors have to agree on one shape, and a
#: second copy is how they stop agreeing. What each of their constraints is for
#: is spelled in that module. ``sent_messages`` is the app's own, so its text is
#: here and not in that shared module.
SCHEMA_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE servers (
      id       INTEGER PRIMARY KEY,
      name     TEXT NOT NULL UNIQUE,
      url      TEXT NOT NULL,
      api_key  TEXT NOT NULL DEFAULT ''
    )
    """,
    """
    CREATE TABLE models (
      id               INTEGER PRIMARY KEY,
      server_id        INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      name             TEXT NOT NULL,
      sys_prompt       TEXT NOT NULL DEFAULT '',
      temperature      REAL,
      top_p            REAL,
      top_k            INTEGER,
      min_p            REAL,
      repeat_penalty   REAL,
      presence_penalty REAL,
      reasoning        TEXT,
      supports_vision  INTEGER NOT NULL DEFAULT 0,
      UNIQUE (server_id, name)
    )
    """,
    """
    CREATE TABLE agents (
      id                  TEXT PRIMARY KEY,
      label               TEXT NOT NULL UNIQUE,
      max_tool_iteration  INTEGER NOT NULL DEFAULT 25,
      mcp_enable          INTEGER NOT NULL DEFAULT 1,
      lsp_enable          INTEGER NOT NULL DEFAULT 0,
      system_message      TEXT NOT NULL DEFAULT '',
      readonly            INTEGER NOT NULL DEFAULT 0,
      model_id            INTEGER REFERENCES models(id) ON DELETE SET NULL
    )
    """,
    """
    CREATE TABLE prompt_helpers (
      id          INTEGER PRIMARY KEY,
      color_code  TEXT NOT NULL,
      content     TEXT NOT NULL DEFAULT ''
    )
    """,
    """
    CREATE TABLE preferences (
      id        INTEGER PRIMARY KEY CHECK (id = 1),
      language  TEXT NOT NULL DEFAULT 'auto'
    )
    """,
    """
    CREATE TABLE sent_messages (
      id            INTEGER PRIMARY KEY,
      workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      text          TEXT NOT NULL,
      created_at    TEXT NOT NULL,
      UNIQUE (workspace_id, text)
    )
    """,
    *planning_shared.PLANNING_SCHEMA_STATEMENTS,
)

#: How to reach :data:`SCHEMA_VERSION` from each older level: ``{level: steps}``,
#: the statements that turn a file at ``level`` into one at ``level + 1``, run in
#: order for every level between the one found and the current one. The whole
#: walk is one transaction (:func:`_migrate`), and the level is recorded once, at
#: the end.
#:
#: ``0`` is the empty file — the level SQLite gives a database that has no schema
#: at all, which is what a create leaves behind and what a boot killed before the
#: schema can leave too. Its steps are empty because there is nothing to convert:
#: :func:`_ensure_schema` creates what is missing and the level is raised.
#:
#: ``1`` is the four-table schema: the step adds ``preferences`` beside it.
#:
#: ``2`` is the five-table schema: the step adds the three planning tables and
#: their two indexes, and nothing else — no data is imported and no existing
#: column is touched.
#:
#: ``3`` is the lot run's map row: the step rebuilds ``tasks`` so its state may
#: leave ``ready``, which is how a lot says it is running. Every row and every id
#: is carried over by the rebuild text the store creates from, so no lot is
#: rewritten by the upgrade.
#:
#: ``4`` is the composer's buffer: the step adds ``sent_messages`` and nothing
#: else — no rebuild, no data moved and no existing column touched.
#:
#: Every other level needs its own entry before :data:`SCHEMA_VERSION` may name
#: it, and a level with no entry is **refused**: an upgrade path invented under
#: time pressure is how rows are lost, so this app never guesses at a schema it
#: does not know.
UPGRADES: dict[int, tuple[str, ...]] = {
    0: (),
    1: (
        """
        CREATE TABLE preferences (
          id        INTEGER PRIMARY KEY CHECK (id = 1),
          language  TEXT NOT NULL DEFAULT 'auto'
        )
        """,
    ),
    2: planning_shared.PLANNING_SCHEMA_STATEMENTS,
    3: planning_shared.PLANNING_TASKS_REBUILD,
    4: (
        """
        CREATE TABLE sent_messages (
          id            INTEGER PRIMARY KEY,
          workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
          text          TEXT NOT NULL,
          created_at    TEXT NOT NULL,
          UNIQUE (workspace_id, text)
        )
        """,
    ),
}

#: The nine tables, in schema order — the store's whole vocabulary. The tests
#: assert the file holds exactly these, and the accessors answer from them. A
#: tenth table would have to be added here.
TABLE_NAMES: tuple[str, ...] = (
    "servers",
    "models",
    "agents",
    "prompt_helpers",
    "preferences",
    "sent_messages",
    "workspaces",
    "documentations",
    "tasks",
)
