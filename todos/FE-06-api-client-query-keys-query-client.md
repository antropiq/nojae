# FE-06 — API client, query keys, and the QueryClient with transport-only retry

## Context

Server state goes to TanStack Query, and the retry policy stays ours: the
current `fetchWithRetry` retries **transport failures only**, and that
distinction is a product rule (ARCHITECTURE §3.1, §11; API-CONTRACT §7). Getting
it wrong doubles the backend's `--network-max-retry` budget and corrupts the
batch lot's outcome accounting.

Read before starting: `docs/frontend/API-CONTRACT.md` §1 (the backend declares no
`response_model`), §2 (the 49 endpoints), §5 (query-key discipline: workspace-
scoped vs install-scoped), §7 (the four failure kinds and who owns each);
`docs/frontend/ARCHITECTURE.md` §3.1 and §11; and `web/src/lib/api-fetch.js` —
48 lines whose header comment is the whole rationale — plus `withWorkspace(url)`
in `web/src/composables/useWorkspaceSession.js`.

## Deliver

* `web-next/src/shared/api/client.ts` — the fetch wrapper: the transport-only
  retry (same shape as `fetchWithRetry`: retries on a thrown transport error,
  **never** on a `4xx`/`5xx` answer, exponential backoff, 2 retries, 300 ms base
  delay), and `describeTransportError` producing the same actionable sentence
  ("Network unavailable — could not reach the server. Check the connection and
  try again. [raw]") with the raw error kept in a trailing bracket for the
  console only.
* `web-next/src/shared/api/keys.ts` — **every** query key, typed, in one place,
  covering the endpoint groups of API-CONTRACT §2. Workspace-scoped keys carry
  the workspace (`fsTree`, `fsFile`, `fsStatus`, batch, workspace); install-
  scoped keys do not (servers, models, agents, prompt-helpers, mcp, lsp, config,
  wizard). This is the typed replacement for `withWorkspace(url)`: the field name
  is written once (invariant 5).
* `web-next/src/app/providers.tsx` — the QueryClient configured around the
  client: `retry` decides on the **failure kind** (retry a transport failure,
  never an endpoint refusal), `refetchOnWindowFocus` off (a local single-user
  app), and the defaults documented.
* Zod response validation at the boundary: a `parseResponse(schema, payload)`
  helper in `shared/api/`, so a response that does not match its schema is a
  visible error, not a silent `undefined`. The per-area schemas themselves are
  written by the tasks that need them (FE-21 chat, FE-30 fs, FE-42 config…), so
  only the helper and its test belong here.
* Unit tests: transport failure retries, `422` does not retry, the retry count
  and backoff, the error sentence's shape, and that a key builder is stable.

## Files touched

`web-next/src/shared/api/client.ts`, `web-next/src/shared/api/keys.ts`,
`web-next/src/app/providers.tsx`, `web-next/tests/apiClient.test.ts`,
`web-next/tests/queryKeys.test.ts`.

## Rules it must not break

* Invariant 5: the workspace field name appears in exactly one place.
* API-CONTRACT §7 row 2: the browser never retries a *server → model endpoint*
  wait. The `reconnecting` frame drives the UI; a frontend retry on top is the
  trap this document names twice.
* The ESLint rule from FE-05: `fetch(` may appear only in `shared/api/` and
  `shared/stream/`.
* Do not add `response_model` or OpenAPI generation to the backend — out of
  scope (MIGRATION-PLAN §10, API-CONTRACT §6).
* AGENTS.md: no file over 1 000 lines; KISS.

## Depends on

FE-01, FE-02, FE-05.

## Done when

* `npm run test` passes for the two new test files.
* `npm run lint` exits 0, and putting a bare `fetch(` in a component fails it.
* `grep -c "workspace" web-next/src/shared/api/keys.ts` shows the field spelled
  once per key builder and nowhere else in `src/` (check with a grep for the
  query-string spelling used by the backend).
* `npm run build` and `npm run typecheck` exit 0.
* One commit made, then this file moved to `todos/done/`.
