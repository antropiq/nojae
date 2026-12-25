# plan-11 — Retire the file-based lot machinery

Spec: `docs/specs/planning-store.md` §10.4, §10.2 (no import), §3 (out of
scope: import), §13.1.9, §13.1.11.

## Deliver

The old lot machinery is deleted, not left as a second path:

* In `src/core/batch.py`: `PREFIX_PATTERN`, `leading_digit_run`,
  `parse_task_number`, `skipped_reason`, `read_heading`, `read_lot_text`,
  `resolve_lot_dir`, `task_prefixes`, `DONE_SUBFOLDER`, `HEADING_SCAN_BYTES`,
  `DEFAULT_LOT_DIR`, `MAX_BATCH_LOT_BYTES`, `MAX_BATCH_TASKS`, the three folder
  locks and the `mcp_connectors.path_policy` / `editorfs.policy._is_within` /
  `fscase` imports that served them. What is left of the module is the
  store-backed reader of plan-07 and the docstring that says so.
* `GET /batch/prefixes` and the `?prefix=&dir=` form of `GET /batch/tasks` are
  gone: no compat shim, no redirect.
* No import of old `docs/` files or `todos/` folders: they stay on disk,
  unowned and unread. Do not write a migration, do not delete anyone's files.
* `mcp_connectors/path_norm.py`'s docstring references to the lot folder are
  reworded where they now name a caller that no longer exists (the module
  itself is unchanged and still shared).
* `web/src/shared/domain/batch-lot-rules.ts`: `PREFIX_PATTERN` (the client
  mirror) and any leftover prefix/dir plumbing go away.
* The e2e spec that runs a lot on files — `web/e2e/11-two-tabs.spec.ts`, which
  writes `todos/ed-01-a-task.md` and picks `ed-` from the dropdown — is
  re-pointed at the store: seed a `taskified` documentation and its tasks
  through the app's own seams, keep the claim/refusal assertions it makes about
  two tabs, and keep it one test of the lot claim, not of the store.
* `web/src/shared/api/schema/batch.ts` and the locales: any key this deletion
  orphans is removed from **all four** catalogues together.

## Touches

* `src/core/batch.py`
* `src/api/routes/batch.py`
* `mcp_connectors/path_norm.py` (docstring only)
* `web/src/shared/domain/batch-lot-rules.ts`
* `web/src/shared/api/schema/batch.ts`, `web/src/shared/i18n/locales/{en,fr,de,es}.json`
* `tests/test_batch.py` (drop the folder-lock, skipped/truncated and
  prefix-listing classes; keep the gate, claim and prompt-ordering ones)
* `tests/test_console_policy.py` / `tests/test_editorfs_builtin_policy.py` if
  they assert batch mode's deny-list reach (the reason they name it disappears)
* `web/e2e/11-two-tabs.spec.ts`

## Must not break

* The workspace lot claim, the lot gate and the prompt-injection order
  (`agent_instructions` → `skills` → `mode_instructions` → `batch_instructions`)
  — those tests stay, store-backed.
* `path_norm`, `path_policy`, `policy_shared` and their suites: the batch
  reader stops importing them; nothing about the connectors' own rules changes.
* Nothing writes a planning artifact into a project (AGENTS.md's "no probes in
  the working tree" applies to the tests too: `tmp_path` only).
* Do **not** run the whole e2e package to validate this — AGENTS.md: "Never run
  all test suites of the e2e package unless the user asks you to do so." Update
  the one spec and run that one spec if the e2e harness is already set up;
  otherwise say so in the report.

## Depends on

plan-08, plan-09, plan-10.

## Done when

`pytest tests/test_batch.py tests/test_path_norm.py tests/test_prompt_helpers_api.py`
is green, `cd web && npx vitest run tests/batchRetries.test.tsx tests/batchContextOverflow.test.tsx tests/languageCatalogues.test.ts`
is green, and each of `PREFIX_PATTERN`, `parse_task_number`, `DONE_SUBFOLDER`
and `todos/done` searched for across `src` and `web/src` answers nothing outside
the places plan-12 rewrites (a user doc). No route other than the two
store-backed reads and the claim/release pair remains under `/batch`.
