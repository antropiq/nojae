// Every query key, in one place.
//
// Why: a read is cached under a key, and the key must say everything the answer
// depends on. The current code spells the workspace into a URL with
// `withWorkspace(url)` so the field name exists once; the key is the typed
// version of that — a query that reads the tree cannot be asked for one without
// saying which folder, and changing folder invalidates exactly the right cache
// and nothing else.
//
// The two scopes are the backend's, listed in `src/api/routes/seam.py`:
//
// * **workspace-scoped** — the key carries the folder the request names, because
//   that is the folder the answer describes.
// * **installation-scoped** — rows of `nojae.db` or the install's own settings:
//   they do not change when a tab moves to another folder.
//
// The chat stream and its pause have no key: a turn is not a cache. Neither has
// `POST /api/lsp/query`: its answer is about the buffer's current text, which
// travels with the request, so nothing stable identifies it. The writes are
// mutations, which invalidate a group rather than name a cache.

/** The folder a request is about, as the tab holds it — its canonical text. */
export type WorkspaceKey = string

/**
 * The key prefixes a folder change invalidates, and nothing else.
 *
 * The wizard's scan is here and its two installation reads are not: the scan
 * describes the folder, the catalogue and the connection do not.
 */
export const workspaceKeyPrefixes = [
  ['fs'],
  ['batch'],
  ['planner'],
  ['hubs'],
  ['sent-messages'],
  ['workspace'],
  ['wizard', 'scan'],
] as const

/** The key prefixes a folder change leaves alone. */
export const installationKeyPrefixes = [
  ['health'],
  ['config'],
  ['terminal'],
  ['wizard', 'catalogue'],
  ['wizard', 'connection'],
] as const

export const queryKeys = {
  // -- the connection ------------------------------------------------------

  /** `GET /api/health` — the app bar's indicator. */
  health: () => ['health'] as const,

  // -- installation-scoped reads -------------------------------------------

  /** `GET /api/config` — the install's models, servers and boot flags. */
  config: () => ['config'] as const,

  /** `GET /api/servers` */
  servers: () => ['config', 'servers'] as const,

  /**
   * `GET /api/models` — the live model listing of **one endpoint**.
   *
   * The URL and the key are part of the answer's identity, exactly as they are in
   * the request: a listing fetched from an endpoint is not an answer about another
   * one, so a save that moves a server cannot leave its old listing behind. It is
   * still installation-scoped — no folder is involved.
   */
  models: (serverUrl = '', apiKey = '') => ['config', 'models', serverUrl, apiKey] as const,

  /** `GET /api/agents` */
  agents: () => ['config', 'agents'] as const,

  /** `GET /api/prompt-helpers` */
  promptHelpers: () => ['config', 'prompt-helpers'] as const,

  /**
   * `GET /api/terminal` — the live PTYs.
   *
   * One registry for the whole app: each row names the folder its shell was
   * born in, and neither the registry nor a live session moves when a tab
   * re-points.
   */
  terminal: () => ['terminal'] as const,

  /** `GET /api/wizard/catalogue` — committed data; no folder is read. */
  wizardCatalogue: () => ['wizard', 'catalogue'] as const,

  /** `GET /api/wizard/connection` — who the dialog would run as. */
  wizardConnection: (agentMode: string) => ['wizard', 'connection', agentMode] as const,

  /**
   * `GET /api/workspace/browse` — the folder picker's one level.
   *
   * The key names the **browsed** folder, never the tab's: a browse answer is
   * about an arbitrary folder, so no group a folder move invalidates owns it.
   */
  folderBrowse: (folder: string) => ['browse', folder] as const,

  // -- workspace-scoped reads ----------------------------------------------

  /**
   * `GET /api/workspace` — the boot read.
   *
   * `root` is what the tab remembers; an empty one is the request that asks the
   * server which folder a new tab lands on.
   */
  workspace: (root: WorkspaceKey) => ['workspace', root] as const,

  /** `GET /api/fs/tree` — one directory level, `path` relative to the folder. */
  fsTree: (root: WorkspaceKey, path = '') => ['fs', 'tree', root, path] as const,

  /** `GET /api/fs/file` — one whole text, with the `mtime` the save guard compares. */
  fsFile: (root: WorkspaceKey, path: string) => ['fs', 'file', root, path] as const,

  /** `GET /api/fs/diff` — the two sides of one file. */
  fsDiff: (root: WorkspaceKey, path: string) => ['fs', 'diff', root, path] as const,

  /**
   * `GET /api/fs/search` — one query inside one scope.
   *
   * The flags are part of the key: the same words asked case-sensitively and
   * case-insensitively are two different answers.
   */
  fsSearch: (root: WorkspaceKey, scope = '', query = '', caseSensitive = false, regex = false) =>
    ['fs', 'search', root, scope, query, caseSensitive, regex] as const,

  /** `GET /api/fs/files` — the quick-open candidates, fetched once per dialog open. */
  fsFiles: (root: WorkspaceKey) => ['fs', 'files', root] as const,

  /**
   * `GET /api/fs/stat` — the freshness probe for the buffers that are open.
   *
   * The path list is the key, so two sets of open buffers never share an answer;
   * it is sorted, so the order the buffers happen to be listed in is not.
   */
  fsStat: (root: WorkspaceKey, paths: readonly string[]) =>
    ['fs', 'stat', root, [...paths].sort()] as const,

  /** `GET /api/fs/status` — git's unstaged set for the whole tree, one call. */
  fsStatus: (root: WorkspaceKey) => ['fs', 'status', root] as const,

  /**
   * `GET /api/fs/session-files` — the same changed set, split new/modified.
   *
   * Its own key rather than a read of `fsStatus`: the tree's marks are a cache
   * invalidated by the app's own writes, and this one is asked on a timer while
   * a session runs — sharing a key would make the two decide each other's
   * staleness.
   */
  fsSessionFiles: (root: WorkspaceKey) => ['fs', 'session-files', root] as const,

  /**
   * `GET /api/batch/tasks?documentation=<id>` — one documentation's task lot.
   *
   * The lot's folder is part of its pin: every completion check names the folder
   * the run started on, so a tab that moves afterwards re-roots nothing.
   */
  batchLot: (root: WorkspaceKey, documentation: number) =>
    ['batch', 'tasks', root, documentation] as const,

  /** `GET /api/batch/documentations` — the `taskified` lots this workspace holds. */
  batchDocumentations: (root: WorkspaceKey) => ['batch', 'documentations', root] as const,

  /** `GET /api/batch/background/trace` — this workspace's running lot's frames. */
  backgroundTrace: (root: WorkspaceKey) => ['batch', 'background', 'trace', root] as const,

  /** `GET /api/planner/tree` — every specification of this folder, no body. */
  plannerTree: (root: WorkspaceKey) => ['planner', 'tree', root] as const,

  /**
   * `GET /api/planner/node` — one node's body.
   *
   * The kind is part of the key beside the id: a documentation, a task and a
   * thread of the same number are three different bodies, and none of them is
   * another folder's.
   */
  plannerNode: (root: WorkspaceKey, kind: 'documentation' | 'task' | 'conversation', id: number) =>
    ['planner', 'node', root, kind, id] as const,

  /**
   * `GET /api/mcp` — this folder's declared connectors with live status.
   *
   * A hub is bound to a folder at birth, so the answer is the folder's: two tabs
   * on two folders list two different sets of connectors.
   */
  mcp: (root: WorkspaceKey) => ['hubs', 'mcp', root] as const,

  /** `GET /api/lsp` — this folder's declared language servers with live status. */
  lsp: (root: WorkspaceKey) => ['hubs', 'lsp', root] as const,

  /**
   * `GET /api/lsp/log` — the tail of one server's log, in this folder.
   *
   * Two folders can declare the same id, and the panel that shows one must not
   * tail the other's file.
   */
  lspLog: (root: WorkspaceKey, server: string) => ['hubs', 'lsp', 'log', root, server] as const,

  /** `GET /api/wizard/scan` — the derived facts about this folder, never its bytes. */
  wizardScan: (root: WorkspaceKey) => ['wizard', 'scan', root] as const,

  /** `GET /api/sent-messages` — this folder's buffer of sent messages. */
  sentMessages: (root: WorkspaceKey) => ['sent-messages', root] as const,
} as const
