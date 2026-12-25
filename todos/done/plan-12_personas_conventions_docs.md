# plan-12 — The words: three personas, the generated block, the user docs

Spec: `docs/specs/planning-store.md` §7.4, §7.5, §10.5, §11 (Agent surface: 19).

## Deliver

The prose an agent reads, and the prose a user reads:

* `src/core/agent_modes_defaults.py`
  * **Architect**: writes the specification through the planning tools into the
    store; no `docs/` folder is named and none is created. Its last drafting act
    is the **lock** — once every open question has an answer, move the document
    to `ready` — and any revision past a lock ends in a re-lock. Keep the
    persona inside the ~15-line budget the module's own docstring states and
    under half `MAX_MODE_SYSTEM_MESSAGE_BYTES` (the `_self_check` enforces it at
    import).
  * **Todo builder**: writes the lot through the planning tools, never a file;
    keeps the "trust the spec, ask nothing, one task per session" guidance.
  * **Task runner**: marks its task `on_going`, works, marks it `done` — and
    says why in a remark when it cannot. No file move anywhere in the text.
    This persona is user-editable: preserve its wording byte for byte except
    where the lot rule changes it, and keep the existing test's expectation
    honest about that.
  * `lot_conventions_block()`: the `<prefix><NN>` / `todos/` / `done/` text is
    replaced by a block rendered from `mcp_connectors/planning_shared` —
    positions (`0` is the big picture, `>= 1` is the run order), the caps
    (`MAX_TASKS_PER_LOT`, `MAX_DOCUMENTATION_BYTES`, `MAX_TASK_BYTES`), the two
    state vocabularies, "done is the row saying done", and "the big picture is
    injected on every turn". **Every number stays interpolated from the live
    constant** — the drift-guard rule stands. The persona line that points at
    "the lot conventions below" stays true.
* `docs/user/04-mode-lot.md`: the chapter describes a folder, a naming
  convention and a `done` subfolder that no longer exist. Rewrite it in the
  chapter's own language and template: the lot is a document the Architect
  wrote and the Todo builder taskified, chosen by title in the dialog, and a
  task ends when its row says done. Keep the screenshots section consistent with
  what the dialog now shows, and drop or re-point the `done`-folder step
  (images under `docs/user/imgs/` may need a note, not a re-shoot).
* Any other user-facing sentence that still teaches the file convention:
  check `docs/FEATURES.md` (its Batch mode paragraph names `todos/` and
  `todos/done`) and `docs/user/09-depannage.md`. Change what the feature
  changed; do not re-edit those documents wholesale.

## Touches

* `src/core/agent_modes_defaults.py`
* `docs/user/04-mode-lot.md`, `docs/FEATURES.md`, `docs/user/09-depannage.md`
* `tests/test_agent_modes.py` (persona and drift-guard classes), and the tests
  in `tests/test_batch.py` / `tests/test_prompt_helpers_api.py` that quote the
  old instruction text

## Must not break

* The drift guard: a test patches a constant in `planning_shared` and the
  generated block's text moves. If the block hard-codes a number, it fails.
* A persona never claims to have read the project instructions file — it says
  "the project instructions above"; personas name each other only through the
  label constants; `BUILT_IN_MODES` order is the seeder's and the dropdown's.
* Personas are second-person instructions, never role descriptions, and the
  boot re-asserts the app-owned `todoBuilder` row from this module (so the new
  block reaches existing installs without a migration).
* A user-edited editable persona is not overwritten — only the app-owned
  reserved agent's generated block is re-asserted.
* Comments/docstrings in code stay short and never reference a plan; a user doc
  is documentation, not a docstring, so it does not cite spec sections.

## Depends on

plan-01 (the constants the block renders), plan-05 (the verbs the personas
name), plan-07 (the reads the user doc describes).

## Done when

`pytest tests/test_agent_modes.py tests/test_appdb_seed.py tests/test_batch.py`
is green and proves spec §11-19: none of the three personas and none of the
generated block names a file, folder, prefix or `done` move; patching
`MAX_TASKS_PER_LOT` (or the documentation cap) in `planning_shared` moves the
block's text; the Architect's instructions end drafting with a lock and re-lock
after a revision; the Task runner's text says `on_going`, `done` and a remark
when it cannot. `docs/user/04-mode-lot.md` describes the store and the dialog a
user actually sees.
