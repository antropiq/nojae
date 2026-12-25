# plan-02 — Store schema level 3: three tables, one upgrade step

Spec: `docs/specs/planning-store.md` §5, §5.1, §10.1, §11 (Store: 1–4).

## Deliver

The install's `nojae.db` gains the three planning tables and their two indexes,
at `SCHEMA_VERSION 3`, without any data import:

* `src/core/appdb/constants.py`: `SCHEMA_VERSION = 3`; the three `CREATE TABLE`
  and two index statements **appended** to `SCHEMA_STATEMENTS`, taken from the
  text `planning_shared` exports (not re-typed); a `UPGRADES[2]` entry holding
  those same statements; `TABLE_NAMES` grows from five to eight names in schema
  order; the module docstring and the `#: The schema…` comment updated from
  "five tables" to the new count (they are documentation of the shape, and a
  stale count is a lie).
* No migration of any data, no side table, no column added to an existing table.
* A store already at level 3 must be untouched on re-open (the existing gate
  rule), and a level-3 file opened by an app that knows only level 2 must still
  be refused naming the level — that branch is untouched code, but it needs a
  test at the new level.

## Touches

* `src/core/appdb/constants.py`
* `src/core/appdb/__init__.py` (only if the façade must bind a new name)
* `tests/test_appdb_store.py` — extend the existing schema/upgrade classes;
  add the level-3 cases rather than a second file
* Possibly `tests/test_appdb_seed.py` / `tests/test_store_hermeticity.py` if
  they enumerate table names (they read `appdb.TABLE_NAMES`, so check, don't assume)

## Must not break

* The version gate rules in `src/core/appdb/gate.py`: one transaction for the
  whole walk, the level recorded once at the end, an unknown level refused
  rather than guessed, a file at the current level left byte-identical.
* The store package remains the only code that speaks SQL to this file
  (`tests/test_appdb_store.py::test_nothing_else_in_the_app_writes_sql`).
* `connect()` never creates the file; WAL, `PRAGMA foreign_keys = ON` and the
  5 s busy timeout ride on every handle.
* AGENTS.md: tests are behavioural contracts, run fast, no hard-coded paths,
  no probes in the working tree (use the `store_root` fixture that patches
  `appdb.PROJECT_ROOT`).

## Depends on

plan-01 (the statement text and vocabularies come from `planning_shared`).

## Done when

`pytest tests/test_appdb_store.py` is green and the new cases prove spec §11
1–4: a fresh store boots at level 3 with exactly the eight tables; a level-2
store boots at level 3 and keeps every existing row; a level-3 file is refused
by an app that knows only level 2, naming the level; re-opening a level-3 store
changes nothing; and at the schema level alone the store refuses two tasks at
one `position`, a second `is_big_picture` row for one documentation, an orphan
task, an unknown status string, and a big-picture row moved out of `ready`.
