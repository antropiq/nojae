# FE-49 — Documentation sweep: README, setup docs, and the `AGENTS.md` flag

## Context

The rewrite makes two documents wrong. `README.md:6` says "Vue 3 in front", and
`AGENTS.md` describes the frontend as "Vue3 + JavaScript". FRONTEND-MIGRATION §6
flags both, and states the constraint plainly: **`AGENTS.md` is user-owned and
will not be edited without authorisation.** This task fixes what it may fix and
reports what it may not.

Read before starting: `docs/FRONTEND-MIGRATION.md` §6 (the last bullet), §4 (the
target at a glance — the wording to use); `docs/frontend/STACK.md` §9 (the script
list, which is what the setup docs will tell a developer to run); `AGENTS.md`
(the rule: "This **AGENTS.md** file is owned by the user: You must not edit it
yourself unless the user asks you to do so"); and the current docs:
`README.md`, `docs/SETUP.md`, `docs/FEATURES.md`, `docs/CONFIGURATION.md`.

## Deliver

* `README.md` — the stack line updated to what the app now is (React + Material
  UI + TypeScript in front). Keep the sentence's rhythm; change only what is
  false.
* `docs/SETUP.md` — every frontend command, port and path that the promotion
  changed: the install step, the build step, the Playwright install note, the
  dev-server line (`cd web && npm run dev` and its `/api` proxy target), and the
  test commands (`pytest` for the backend, `cd web && npm test` for the
  frontend, `npm run test:e2e` for e2e). Add the two commands the new tree has
  and the old did not: `npm run typecheck` and `npm run lint`.
* `docs/FEATURES.md`, `docs/CONFIGURATION.md` — check them for a frontend claim
  that is now false (a Pico reference, a Vue component name, a `theme.css`
  mention) and correct only what is false. Do not rewrite prose that is still
  true.
* A short note in `docs/FRONTEND-MIGRATION.md` marking the effort as landed, if
  the document reads better with it — optional, and only a line.
* **The `AGENTS.md` flag, not an edit.** Add a section to `bugs.md` (the project's
  reporting file) recording that `AGENTS.md` still says "Vue3 + JavaScript" and
  that changing it needs the user's authorisation. Quote the line, do not change
  the file.

## Files touched

`README.md`, `docs/SETUP.md`, `docs/FEATURES.md`, `docs/CONFIGURATION.md`,
`bugs.md`. **Not `AGENTS.md`.**

## Rules it must not break

* `AGENTS.md` is not edited. Not a word.
* Docs are documentation, not a plan: no task numbers, no phase labels, no
  "as of the rewrite" history. State what is true now.
* Do not touch code in this task. If a doc change reveals a code problem, report
  it in `bugs.md`.
* Do not invent commands: every command you write must be one you ran.

## Depends on

FE-48.

## Done when

* `grep -rniE "vue|pico" README.md docs/` returns nothing except a deliberate
  historical note, if you wrote one.
* Every command in `docs/SETUP.md`'s frontend section was run in this checkout
  and succeeded — list them in the commit body.
* `bugs.md` carries the `AGENTS.md` flag with the quoted line.
* One commit made, then this file moved to `todos/done/`.
