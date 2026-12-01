# API contract in the frontend

The contract between `web/` and the FastAPI backend, and how the rewrite makes
it a typed artifact instead of a comment.

## 1. The situation today

Two facts, both verified on the current tree:

- **The backend declares no `response_model`.** Not one in `src/api/routes/`.
  Responses are hand-built dicts. There is therefore nothing to generate
  TypeScript from.
- **The request side *is* typed.** `src/api/routes/inputs.py` holds Pydantic
  models — `ChatIn`, `ChatMessage`, `ChatImageUrl`, and the rest. So the backend
  already knows how to declare a contract; it only does so for what comes in.

The consequence is decision 2: **Zod in the frontend now**, validated at runtime
on every response. OpenAPI generation stays a later, separate backend task
(§6).

## 2. Endpoint inventory

49 routes. All under `/api`. The prefix is `/api` in production and proxied by
Vite to `http://localhost:8001` in development — that proxy config is kept as-is.

### Health

| Method | Path | Used by |
|---|---|---|
| GET | `/api/health` | the AppBar connection indicator |

### Configuration

| Method | Path |
|---|---|
| GET | `/api/config` |
| GET | `/api/workspace` |
| GET | `/api/terminal` |

### Servers and models

| Method | Path |
|---|---|
| GET | `/api/servers` |
| POST | `/api/servers/add` |
| POST | `/api/servers/save` |
| POST | `/api/servers/delete` |
| GET | `/api/models` |
| POST | `/api/models/add` |
| POST | `/api/models/save` |
| POST | `/api/models/delete` |

### Agents

| Method | Path |
|---|---|
| GET | `/api/agents` |
| POST | `/api/agents/add` |
| POST | `/api/agents/save` |
| POST | `/api/agents/delete` |

### Prompt helpers

| Method | Path |
|---|---|
| GET | `/api/prompt-helpers` |
| POST | `/api/prompt-helpers/add` |
| POST | `/api/prompt-helpers/save` |
| POST | `/api/prompt-helpers/delete` |

### Tool hubs

| Method | Path |
|---|---|
| GET | `/api/mcp` |
| POST | `/api/mcp` |
| POST | `/api/mcp/restart` |
| GET | `/api/lsp` |
| POST | `/api/lsp` |
| POST | `/api/lsp/restart` |
| POST | `/api/lsp/query` |
| GET | `/api/lsp/log` |

### Connector wizard

| Method | Path |
|---|---|
| GET | `/api/wizard/catalogue` |
| GET | `/api/wizard/connection` |
| GET | `/api/wizard/scan` |
| POST | `/api/wizard/propose` |
| POST | `/api/wizard/prepare` |

### Chat

| Method | Path | Shape |
|---|---|---|
| POST | `/api/chat` | **SSE stream** — see §3 |
| POST | `/api/chat/pause` | JSON |

### Batch

| Method | Path |
|---|---|
| GET | `/api/batch/tasks` |
| GET | `/api/batch/prefixes` |

### Filesystem and git

| Method | Path |
|---|---|
| GET | `/api/fs/tree` |
| GET | `/api/fs/file` |
| GET | `/api/fs/search` |
| GET | `/api/fs/files` |
| PUT | `/api/fs/file` |
| POST | `/api/fs/create` |
| DELETE | `/api/fs/file` |
| POST | `/api/fs/rename` |
| POST | `/api/fs/move-batch` |
| GET | `/api/fs/stat` |
| GET | `/api/fs/status` |
| GET | `/api/fs/diff` |

## 3. The chat stream

This is the contract that breaks silently today, so it gets the most care.

### 3.1 Wire format

`src/api/events.py` serialises every frame as:

```
id: <seq>
event: <name>
data: <json>

```

Two things to note, both easy to get wrong in a rewrite:

- **The frame name is duplicated.** It appears in the `event:` line *and* as the
  `event` key inside the JSON payload. The parser reads the `event:` line for
  dispatch and keeps the payload as-is.
- **`id:` is a monotonic sequence**, not an opaque token. It is what lets the
  client detect a gap.
- A `None` sentinel ends the generator; it is not a frame.

### 3.2 Transport

The chat is a **POST** returning a stream. `EventSource` cannot do that, which is
why the current code uses `fetch` + `response.body.getReader()` and decodes SSE
by hand. That stays. Three current tests assert the absence of `EventSource` and
`WebSocket`; in the target the same rule is an ESLint restriction
(ARCHITECTURE §6).

### 3.3 The ten frames

Every frame becomes a member of a **discriminated union**, keyed on `event`. The
field lists below are read from `src/core/chat.py`, not guessed.

| `event` | Payload fields |
|---|---|
| `token` | `text` |
| `reasoning_delta` | `text` |
| `reasoning` | *(marker: the reasoning phase opened)* |
| `tool_call` | `id`, `tool`, `server`, `argsPreview`, `iteration`, `maxIterations`, `bad?` |
| `tool_result` | `id`, `ok`, `preview` |
| `usage` | `tokens`, `decode`, `contextTokens`, `contextEstimated` |
| `done` | `took`, `ttft`, `decode`, `waited`, `tokens`, `tokensEstimated`, `contextTokens`, `contextEstimated` |
| `pause_ack` | `partial` |
| `reconnecting` | `attempt`, `budget`, `waitSeconds`, `message` |
| `error` | `message`, `truncated?`, `contextOverflow?` |

Three semantics in that table that the UI depends on and that a rewrite must not
re-derive:

- **`done.took` includes the endpoint waits; `done.waited` is the part that was
  waiting.** The backend comment is explicit: do not subtract one from the other.
  The clock shows "took 1 minute and waited 40" by reading both, and the session
  clock *excludes* waits while the turn's own span *keeps* them.
- **`done.decode` is cumulative across tool rounds**, and is the tok/s
  denominator. `took - ttft` is wrong once tools ran, because it would include
  tool execution and the gaps between rounds.
- **`contextTokens` is the occupancy of the final round, not a sum.** It is the
  figure comparable against the endpoint's `n_ctx`.

### 3.4 The typed shape

```ts
// shared/stream/frames.ts
const tokenFrame      = z.object({ event: z.literal('token'), text: z.string() })
const reasoningFrame  = z.object({ event: z.literal('reasoning') })
const reasoningDelta  = z.object({ event: z.literal('reasoning_delta'), text: z.string() })
const toolCallFrame   = z.object({
  event: z.literal('tool_call'),
  id: z.string(),
  tool: z.string(),
  server: z.string(),
  argsPreview: z.string(),
  iteration: z.number(),
  maxIterations: z.number(),
  bad: z.boolean().optional(),
})
// … one per frame

export const serverFrame = z.discriminatedUnion('event', [
  tokenFrame, reasoningFrame, reasoningDelta,
  toolCallFrame, toolResultFrame, usageFrame,
  doneFrame, pauseAckFrame, reconnectingFrame, errorFrame,
])
export type ServerFrame = z.infer<typeof serverFrame>
```

The payoff is at the dispatch site. Today `useChat.js:908-1099` is a `switch`
over ten string literals with no exhaustiveness check: a new frame arriving from
the server is silently ignored. With the union, the `switch` on a `ServerFrame`
has a `default` branch that TypeScript can prove unreachable, and adding a frame
to the schema makes every handler that forgets it a compile error.

### 3.5 What happens when a frame fails validation

A frame that does not match its schema is a bug in one of the two sides, and it
must be visible. The rule:

1. Log the offending payload to the console, with the frame's `id`.
2. Render one error line in the conversation, naming the frame.
3. **Do not** close the stream — a malformed frame is not a lost turn.
4. If the terminal `done` frame never arrives, the turn ends as an error, because
   the backend guarantees exactly one terminal event per stream.

## 4. The request side

The request bodies already have Pydantic models. The frontend mirrors them with
Zod, and the mirror is checked by a test rather than by a comment.

The clearest case is image validation. `useChat.js:109` currently carries:

> Must mirror the backend ChatImageUrl validation (routes.py)

The backend rule (`src/api/routes/inputs.py:602`) is: `image_url.url` must match
`data:image/<png|jpeg|webp|gif>;base64,…`, must decode as valid base64, and is
size-capped. The frontend enforces the same rule before attaching, so the
seventh image and the oversized one are refused as you attach rather than after a
round trip.

In the target, that rule lives in one zod schema used by the composer, and a test
asserts the schema's shape against the documented backend rule. The comment
becomes code.

`ChatIn` also makes one thing explicit that the frontend must respect:
**`agentMode` is required, with no server-side default.** A body without it is a
422 naming the field, not a turn that runs as some agent nobody chose.

## 5. Query-key discipline

Every read goes through a query key that carries the workspace when the endpoint
does. The current code has `withWorkspace(url)` for the same reason — write the
field name once — and the query key is the typed version of that.

```ts
queryKeys.fsTree(workspace)      // ['fs', 'tree', workspace]
queryKeys.fsFile(workspace, p)   // ['fs', 'file', workspace, p]
queryKeys.fsStatus(workspace)    // ['fs', 'status', workspace]
queryKeys.config.servers()       // ['config', 'servers']   — not workspace-scoped
```

Two groups, and the distinction matters:

- **Workspace-scoped**: everything under `/fs/*`, `/batch/*`, `/workspace`.
  Changing the active folder invalidates this whole group.
- **Install-scoped**: `/servers`, `/models`, `/agents`, `/prompt-helpers`,
  `/mcp`, `/lsp`, `/config`, `/wizard/*`. These are rows of `nojae.db` or the
  install's own settings. They do **not** change when the folder changes.

Getting this wrong would either re-fetch the server list on every folder switch
or leave a stale tree after one.

## 6. Later: generating the types from OpenAPI

The end state is `response_model` on the routes and `openapi-typescript` in the
build. It is deferred, not abandoned, and the reason is honest: it means touching
11 routers, which is backend work in a frontend project.

When it happens, the Zod schemas do not disappear. They keep their job at the SSE
boundary, where OpenAPI generation does not reach, and they stay the runtime
guard for the frames.

The order that makes it cheap:

1. Now: Zod schemas in the frontend, hand-written from the observed payloads.
2. Later: add `response_model` to the JSON routes.
3. Then: generate types, and make the hand-written schemas *checked against* the
   generated ones instead of replacing them.

## 7. Error shapes

The current frontend distinguishes three failure kinds and the target keeps the
distinction (ARCHITECTURE §11). What has to be written down is which side owns
each:

| Failure | Owner | Frontend behaviour |
|---|---|---|
| Browser → server link broke | frontend | `describeTransportError` equivalent, retry transport-only |
| Server → model endpoint refused with *ask again later* | **backend** | nothing extra; the `reconnecting` frame drives the `Reconnecting 2/3` line |
| Hard refusal (revoked key, unknown model, malformed request) | backend reports, frontend displays | one final error line, no retry |
| Stream broke **after** text arrived | backend reports | final, with the partial kept. Never replayed: replaying duplicates the text or discards it silently |

The second row is the trap. The retry budget `--network-max-retry` sits between
the server and the endpoint. A frontend that adds its own retry on top doubles
the budget and corrupts the batch lot's outcome accounting, which reads the
turn's normal terminal frame to decide whether a task finished.
