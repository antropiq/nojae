# plan-06 — Declaring `planner`, and re-asserting the built-in connectors

Spec: `docs/specs/planning-store.md` §7 (the connector is built-in, declared in
the default template), §10.3, §11 (Agent surface: 20).

## Deliver

The `planner` connector reaches every workspace, including the folders admitted
before this feature existed:

* `mcp_connectors/mcp-settings.default.json` gains a `planner` entry beside
  `console` and `fedit`: `type: local`, `enable: true`, a short description, and
  the command `${NOJAE_PYTHON_ROOT}` + `${PROJECT_ROOT}/mcp_connectors/planner_mcp.py`
  + `--root-dir ${NOJAE_PATH_LOCATION}` + `--transport stdio`, plus the flag
  plan-04 defined that carries the store file (`${PROJECT_ROOT}/nojae.db`).
  The three `${…}` references stay unresolved in the template — they expand on
  every read, which is what keeps one seeded file correct on every machine.
* `src/core/mcphub/seed.py`: the seed step **re-asserts the built-in entries**.
  A declaration file that is absent is created from the template exactly as
  today; a declaration file that exists is opened, and each built-in entry
  (`console`, `fedit`, `planner`) that is **absent is added**, while an entry
  that is present is left byte for byte — including a user who set
  `enable: false` (a disabled connector stays disabled) and including a
  hand-edited command line. This mirrors how the store's boot re-asserts the
  app-owned agent row, and it is one mechanism for all three names.
* Whatever the hub reports about a seeded or re-asserted file keeps its
  `created | existing | failed` state shape; a re-assertion that had to write
  counts as neither "created" nor silently-succeeded — say which entries were
  added, so the workspace note is honest.
* The connector list the Settings/Tools surfaces show needs no new machinery:
  it reads the declaration. Verify that, do not add a second list.

## Touches

* `mcp_connectors/mcp-settings.default.json`
* `src/core/mcphub/seed.py`
* `tests/test_mcp_settings_seed.py` (extend; it already pins "never overwrites")
* `tests/test_hubpool.py` — the case that asserts a fresh root is handed "the
  two shipped connectors" now sees three; update the expectation, not the rule

## Must not break

* "Seeded by exclusive create when a folder is admitted as a workspace, never
  overwritten" — extended to *add what is missing*, never to rewrite what is
  there.
* A seed that cannot happen stays a **note**: the workspace still opens and
  still chats; no route refuses because the seed failed.
* The declaration file's bytes are written as **bytes** (a text-mode write on
  Windows would turn the template's `\n` into `\r\n`).
* `expand_env`'s rule: the three app-owned names are answered by the app only,
  never by the environment.
* Do not make the planning store reachable over HTTP: no route is added here
  (spec §13.1.4).

## Depends on

plan-04 (the connector's flags).

## Done when

`pytest tests/test_mcp_settings_seed.py tests/test_hubpool.py` is green and
proves spec §11-20: a workspace seeded before this feature gains the `planner`
entry on the next seed; a hand-edited declaration (changed command, renamed
description, a connector the user disabled) keeps its own bytes and its own
`enable`; `console` and `fedit` follow the same add-if-absent rule; a fresh
folder is seeded all three from the template byte for byte; and a failed seed is
still a note, not a refusal to open the project.
