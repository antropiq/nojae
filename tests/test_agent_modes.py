"""``core/agent_modes.py`` — the agents' read model over the settings store.

The file this module used to read is gone with its seeder, its mtime token and
its conflict guard (spec §4.7, task 10). What is left is the **read model**: the
vocabulary the chat route and the prompt assembly consume, plus the two
guarantees that are about behaviour rather than storage —

* **it never raises**: a row the store cannot render is a finding, and the rest of
  the list still renders (the dropdown is what has to stay usable);
* **the app-owned agent is last**, rendered from code whatever the table says.

Two answers changed with D5, and both are asserted here: the payload carries **no
``default`` key**, and :func:`resolve_mode` narrows to "an id in, a row or
nothing out" — a missing id resolves to nothing, because a turn with none is the
422 that names the field.

Hermeticity: every test runs against the temporary database the suite's autouse
fixture pins, and drives rows through :func:`src.core.appdb` and the routes. No
test opens the install's own store, and no test reads a file for a persona.
"""

import ast
import re
import sqlite3
from pathlib import Path
from typing import Any

import pytest

from mcp_connectors import planning_shared
from src.core import agent_modes, appdb, interaction
from src.core import agent_modes_defaults as defaults

# -- helpers --------------------------------------------------------------------

def rows_by_id() -> dict[str, dict[str, Any]]:
    """Every agent the store's read answers, by id."""
    return {agent["id"]: agent for agent in appdb.resolve_agents()["agents"]}


def ids() -> list[str]:
    return [mode.id for mode in resolved()["modes"]]


def resolved() -> dict[str, Any]:
    return agent_modes.resolve_modes()


def mode_of(mode_id: str) -> agent_modes.AgentMode:
    for mode in resolved()["modes"]:
        if mode.id == mode_id:
            return mode
    raise AssertionError(f"no agent {mode_id!r} in {ids()}")


def errors() -> list[str]:
    return [f.message for f in resolved()["findings"] if f.kind == agent_modes.KIND_ERROR]


def damage(statement: str, params: tuple = ()) -> None:
    """Write a row the app would never write, to break one column.

    The handle has foreign keys **off** and no transaction: the states this suite
    plants (a column holding the wrong affinity, a ``model_id`` naming no row) are
    exactly the ones the schema's declarations and ``ON DELETE SET NULL`` keep the
    app from reaching, so a handle that enforced them could not create them.
    """
    path = appdb.database_path()
    conn = sqlite3.connect(path.as_uri() + "?mode=rw", uri=True)
    try:
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute(statement, params)
        conn.commit()
    finally:
        conn.close()


def add(agent_id: str, label: str, **fields: Any) -> None:
    """Create one agent through the store's own accessor.

    Not the route: this suite is about the *read* model, so the write it judges is
    the plainest one available. The route's refusals live in
    ``tests/test_api.py``.
    """
    appdb.add_agent(agent_id, label, **fields)


# -- the shape of the answer -----------------------------------------------------

class TestTheAnswerShape:
    def test_the_built_ins_answer_in_order(self):
        assert ids() == ["chat", "code", "architect", "taskRunner", "todoBuilder"]

    def test_there_is_no_default_key(self):
        """D5: a key that always answered "nothing" would be read as meaningful."""
        assert "default" not in resolved()
        assert sorted(resolved()) == ["caps", "findings", "modes"]

    def test_each_mode_is_the_row_the_store_holds(self):
        agent = rows_by_id()["code"]
        mode = mode_of("code")
        assert (mode.id, mode.label) == (agent["id"], agent["label"])
        assert mode.system_message == agent["systemMessage"]
        assert (mode.mcptools, mode.lsptools) == (
            agent["mcpEnable"], agent["lspEnable"]
        )
        assert mode.readonly is agent["readonly"]

    def test_readonly_replaces_editable_and_names_no_agent(self):
        """§4.4: one flag, answering one question — which fields are disabled."""
        modes = resolved()["modes"]
        assert [mode.readonly for mode in modes] == [False, False, False, True, True]
        # The flag is data: nothing here compares an id to name the app-owned one.
        assert not hasattr(agent_modes, "APP_OWNED_MODE_ID")

    def test_the_caps_ride_with_the_answer(self):
        """No cap is spelled in the client, so they travel with the read."""
        caps = resolved()["caps"]
        assert caps["maxIdChars"] == agent_modes.MAX_MODE_ID_CHARS
        assert caps["idPattern"] == agent_modes.MODE_ID_PATTERN
        assert caps["maxPersonaBytes"] == agent_modes.MAX_MODE_SYSTEM_MESSAGE_BYTES
        assert caps["minToolIteration"] == agent_modes.MIN_TOOL_ITERATION

    def test_a_patched_cap_moves_the_payload(self, monkeypatch: pytest.MonkeyPatch):
        monkeypatch.setattr(agent_modes, "MAX_MODE_LABEL_CHARS", 7)
        assert resolved()["caps"]["maxLabelChars"] == 7


class TestTheOrder:
    def test_insertion_order_is_the_dropdown_order(self):
        add("alpha", "Alpha")
        add("zulu", "Zulu")
        assert ids() == [
            "chat", "code", "architect", "taskRunner", "alpha", "zulu", "todoBuilder",
        ]

    def test_the_app_owned_agent_is_last_whatever_the_table_says(self):
        """The modes read's rule, kept: the reserved agent is sorted last."""
        damage("DELETE FROM agents WHERE id = 'todoBuilder'")
        appdb.add_agent("todoBuilder", "Todo builder")
        damage("UPDATE agents SET label = label || ' (renamed)' WHERE id = 'chat'")
        assert ids()[-1] == "todoBuilder"

    def test_a_reserved_agent_whose_row_is_gone_is_still_rendered(self):
        """Code — not a row, not a file — is where that agent is defined (D4)."""
        damage("DELETE FROM agents WHERE id = 'todoBuilder'")
        builder = mode_of("todoBuilder")
        assert builder.readonly is True
        assert builder.instructions


# -- the never-raises promise ----------------------------------------------------

class TestItNeverRaises:
    def test_a_damaged_row_is_reported_and_the_rest_still_render(self):
        damage("UPDATE agents SET max_tool_iteration = 'lots' WHERE id = 'code'")
        payload = resolved()
        assert [mode.id for mode in payload["modes"]] == [
            "chat", "architect", "taskRunner", "todoBuilder",
        ]
        assert len(payload["findings"]) == 1
        finding = payload["findings"][0]
        assert finding.kind == agent_modes.KIND_ERROR
        assert "code" in finding.message

    def test_every_way_a_row_can_be_damaged_is_reported(self):
        for statement in (
            "UPDATE agents SET label = '' WHERE id = 'chat'",
            "UPDATE agents SET mcp_enable = 'yes' WHERE id = 'code'",
            "UPDATE agents SET readonly = 2.5 WHERE id = 'architect'",
            "UPDATE agents SET mcp_enable = 'yes' WHERE id = 'taskRunner'",
            "UPDATE agents SET model_id = 'first' WHERE id = 'todoBuilder'",
        ):
            damage(statement)
        payload = resolved()
        # Every row is dropped as a unit — a persona with tools and no label is
        # the thing this feature exists to prevent — and the app-owned agent is
        # still there from code, so the composer has something to show.
        assert [mode.id for mode in payload["modes"]] == ["todoBuilder"]
        assert len(payload["findings"]) == 5

    def test_an_unopenable_store_answers_the_code_definitions_and_the_sentence(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """A store that cannot be read still leaves the composer something to show."""
        broken = tmp_path / "broken-install"
        broken.mkdir()
        (broken / "nojae.db").mkdir()
        monkeypatch.setattr(appdb, "PROJECT_ROOT", broken)

        payload = resolved()

        # The rows are unreadable, so the *code* definitions answer — including the
        # three editable ones, which are only rows otherwise. That is the point:
        # the composer always has a list, and the finding names the path.
        assert [mode.id for mode in payload["modes"]] == ["todoBuilder"]
        assert len(payload["findings"]) == 1
        assert str(broken / "nojae.db") in payload["findings"][0].message

    def test_the_read_never_raises_for_anything_planted(self):
        damage("UPDATE agents SET system_message = 42 WHERE id = 'chat'")
        damage("UPDATE agents SET mcp_enable = 'yes' WHERE id = 'code'")
        resolved()  # answers, does not raise


# -- resolve_mode ----------------------------------------------------------------

class TestResolvingOneAgent:
    def test_an_id_in_answers_that_mode(self):
        mode, findings = agent_modes.resolve_mode("architect")
        assert mode is not None and mode.id == "architect"
        assert findings == []

    def test_a_missing_id_resolves_to_nothing(self):
        """D5: no server-side default to fall back to, so the contract narrows."""
        for missing in (None, "", "   "):
            mode, _findings = agent_modes.resolve_mode(missing)
            assert mode is None, repr(missing)

    def test_an_unknown_id_resolves_to_nothing(self):
        mode, _findings = agent_modes.resolve_mode("nope")
        assert mode is None

    def test_the_ids_a_message_lists_are_the_ones_the_read_answers(self):
        available = ", ".join(ids())
        assert available == "chat, code, architect, taskRunner, todoBuilder"

    def test_the_findings_ride_along(self):
        damage("UPDATE agents SET label = '' WHERE id = 'code'")
        mode, findings = agent_modes.resolve_mode("chat")
        assert mode is not None and mode.id == "chat"
        assert len(findings) == 1

    def test_the_lot_runner_is_the_builtin_the_seeder_writes(self):
        """The lot's agent is one id, spelled in one place, and it is readonly.

        The lot contract pins an agent, so a second literal for its id is how the
        launcher, the dialog and the seeder stop naming the same row — and the row
        has to keep the two hubs on, or no task could edit the project or mark
        itself done.
        """
        assert agent_modes.LOT_RUNNER_MODE_ID == defaults.TASK_RUNNER_MODE_ID

        mode = agent_modes.lot_runner_mode()

        assert mode is not None
        assert mode.id == agent_modes.LOT_RUNNER_MODE_ID
        assert mode.readonly is True
        assert mode.mcptools is True and mode.lsptools is True

    def test_a_runner_agent_the_store_cannot_answer_is_no_agent_at_all(self):
        """The lot has no fallback: an unreadable row answers ``None``."""
        damage("DELETE FROM agents WHERE id = 'taskRunner'")

        assert agent_modes.lot_runner_mode() is None


# -- the validator (the rules the editor's form and the route share) -------------

class TestTheValidator:
    def test_the_slug_pattern(self):
        assert agent_modes._mode_id_problem("code") is None
        assert agent_modes._mode_id_problem("my-helper_2") is None
        for bad in ("", "Nope", "9lives", "has space", "x" * 33, None, 7):
            assert agent_modes._mode_id_problem(bad) is not None, repr(bad)

    def test_the_id_pattern_is_patchable(self, monkeypatch: pytest.MonkeyPatch):
        monkeypatch.setattr(agent_modes, "MODE_ID_PATTERN", r"^[A-Z]+$")
        assert agent_modes._mode_id_problem("ABC") is None
        assert agent_modes._mode_id_problem("code") is not None

    def test_the_label_rules(self):
        assert agent_modes._label_problem("Code") is None
        for bad in ("", "   ", None, 7, "x" * 41):
            assert agent_modes._label_problem(bad) is not None, repr(bad)

    def test_an_empty_persona_is_a_value_not_a_problem(self):
        """D8: empty means "use the model's own prompt", which is a choice."""
        assert agent_modes._persona_problem("") is None

    def test_a_persona_over_the_byte_cap_is_a_problem(self):
        assert agent_modes._persona_problem(
            "x" * (agent_modes.MAX_MODE_SYSTEM_MESSAGE_BYTES + 1)
        ) is not None
        assert agent_modes._persona_problem(42) is not None

    def test_the_cap_floor_is_one_and_there_is_no_ceiling(self):
        """D9, in both directions."""
        assert agent_modes._tool_iteration_problem(1) is None
        assert agent_modes._tool_iteration_problem(500) is None
        assert agent_modes._tool_iteration_problem(0) is not None
        assert agent_modes._tool_iteration_problem(-3) is not None
        assert agent_modes._tool_iteration_problem(True) is not None
        assert agent_modes._tool_iteration_problem("5") is not None


# -- the module's boundaries -----------------------------------------------------

class TestTheReaderIsAlone:
    def test_no_connector_reads_the_agents(self):
        connectors = Path(agent_modes.__file__).resolve().parents[2] / "mcp_connectors"
        offenders = [
            path.name
            for path in connectors.glob("*.py")
            if "agent_modes" in path.read_text(encoding="utf-8")
            or "agent-modes" in path.read_text(encoding="utf-8")
        ]
        assert offenders == []

    def test_it_imports_no_transport_no_model_and_no_hub(self):
        """Pure core: FastAPI, the LLM transport and the hubs belong elsewhere."""
        tree = ast.parse(Path(agent_modes.__file__).read_text(encoding="utf-8"))
        forbidden = ("fastapi", "litellm", "src.api", "mcphub", "lsphub", "termhub",
                     "editorfs", "chat", "batch", "llmkit")
        offenders: list[str] = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                offenders.extend(
                    alias.name for alias in node.names
                    if alias.name.split(".")[-1] in forbidden
                    or alias.name.startswith(tuple(f"{f}." for f in forbidden))
                )
            elif isinstance(node, ast.ImportFrom):
                module = node.module or ""
                if module.split(".")[-1] in forbidden:
                    offenders.append(module)
        assert offenders == []

    def test_it_opens_no_file_and_writes_nothing(self):
        """The store module owns both; a read model that touched disk would be a
        second answer to where the agents live (§4.1)."""
        source = Path(agent_modes.__file__).read_text(encoding="utf-8")
        tree = ast.parse(source)
        writers = {"write_text", "write_bytes", "mkdir", "makedirs", "unlink",
                   "rename", "remove", "rmdir", "chmod", "symlink", "fdopen"}
        offenders: list[str] = []
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for call in ast.walk(node):
                if (
                    isinstance(call, ast.Call)
                    and isinstance(call.func, ast.Attribute)
                    and call.func.attr in writers
                ):
                    offenders.append(f"{node.name}.{call.func.attr}")
        assert offenders == []
        assert "O_CREAT" not in source
        assert not re.search(r"^\s*(?:import|from)\s+sqlite3\b", source, re.MULTILINE)
        assert "sqlite3.connect(" not in source

    def test_it_holds_no_per_root_cache(self):
        """D11: the database is the cache, so there is nothing to invalidate."""
        source = Path(agent_modes.__file__).read_text(encoding="utf-8")
        assert not re.search(r"\b_CACHE\b|\binvalidate_", source)
        assert "path_location" not in source


class TestConstantsAreSane:
    def test_the_documented_values(self):
        assert agent_modes.MAX_MODE_ID_CHARS == 32
        assert agent_modes.MAX_MODE_LABEL_CHARS == 40
        assert agent_modes.MAX_MODE_SYSTEM_MESSAGE_BYTES == 16 * 1024
        assert agent_modes.MAX_MODE_PERSONA_LINES == 16
        assert agent_modes.MIN_TOOL_ITERATION == 1
        assert agent_modes.RESERVED_MODE_IDS == ("todoBuilder",)
        assert agent_modes.MODE_ID_PATTERN == r"^[a-z][A-Za-z0-9_-]*$"

    def test_the_reserved_id_is_a_valid_agent_id(self):
        for reserved in agent_modes.RESERVED_MODE_IDS:
            assert agent_modes._mode_id_problem(reserved) is None
            assert re.match(agent_modes.MODE_ID_PATTERN, reserved)

    def test_the_persona_line_budget_is_a_positive_int(self):
        budget = agent_modes.MAX_MODE_PERSONA_LINES
        assert isinstance(budget, int) and not isinstance(budget, bool)
        assert budget > 0

    def test_the_self_check_refuses_a_cap_typed_as_a_string(self):
        """The reader promises never to raise about a row; a bad *cap* is different."""
        original = agent_modes.MAX_MODE_ID_CHARS
        agent_modes.MAX_MODE_ID_CHARS = "32"
        try:
            with pytest.raises(ValueError, match="MAX_MODE_ID_CHARS"):
                agent_modes._self_check()
        finally:
            agent_modes.MAX_MODE_ID_CHARS = original
        agent_modes._self_check()


# -- the content module, against the real read model ----------------------------

#: Every mention of an agent inside persona prose, as ``"<Label> mode"``. The
#: test that uses it asks that each such name is one the code actually defines.
MODE_MENTION_RE = re.compile(r"\b([A-Z][A-Za-z]*(?: [a-z][A-Za-z]*)?) mode\b")

PERSONA_TUPLES = (
    ("CHAT_PERSONA", defaults.CHAT_MODE_ID),
    ("CODE_PERSONA", defaults.CODE_MODE_ID),
    ("ARCHITECT_PERSONA", defaults.ARCHITECT_MODE_ID),
    ("TASK_RUNNER_PERSONA", defaults.TASK_RUNNER_MODE_ID),
    ("TODO_BUILDER_PERSONA", defaults.TODO_BUILDER_MODE_ID),
)


def persona_lines(attribute: str) -> list[str]:
    """The lines of one persona, looked up by its module attribute name."""
    return list(getattr(defaults, attribute))


class TestTheSeededDefinition:
    """The one-object argument: the rows a first boot writes and the fallback a
    damaged row answers are the same definition."""

    def test_default_modes_is_the_built_in_list_not_a_second_copy(self):
        modes = defaults.default_modes()
        assert [mode.id for mode in modes] == [
            defaults.CHAT_MODE_ID, defaults.CODE_MODE_ID,
            defaults.ARCHITECT_MODE_ID, defaults.TASK_RUNNER_MODE_ID,
        ]
        assert [mode.label for mode in modes] == [
            defaults.CHAT_LABEL, defaults.CODE_LABEL, defaults.ARCHITECT_LABEL,
            defaults.TASK_RUNNER_LABEL,
        ]
        for mode in modes:
            assert mode.readonly is (mode.id == defaults.TASK_RUNNER_MODE_ID)

    def test_the_app_owned_agent_is_readonly_and_carries_the_conventions(self):
        builder = defaults.todo_builder_mode()
        assert builder.readonly is True
        assert builder.instructions == (defaults.lot_conventions_block(),)

    def test_the_seeded_definition_does_not_name_the_reserved_agent(self):
        for reserved in agent_modes.RESERVED_MODE_IDS:
            assert reserved not in [mode.id for mode in defaults.default_modes()]

    def test_the_seeded_flags_match_the_design(self):
        """The coarse reach of each persona — the table D4 starts from."""
        expected = {
            "chat": (False, False),
            "code": (True, True),
            "architect": (True, False),
            "taskRunner": (True, True),
            "todoBuilder": (True, False),
        }
        for mode_id, flags in expected.items():
            mode = mode_of(mode_id)
            assert (mode.mcptools, mode.lsptools) == flags
            assert mode.system_message, f"{mode_id} has no persona"

    def test_every_persona_is_the_module_constant_join(self):
        """The row, the constants and the resolved mode say one text."""
        lines_by_id = {
            mode_id: persona_lines(attribute)
            for attribute, mode_id in PERSONA_TUPLES
        }
        for mode_id, lines in lines_by_id.items():
            assert mode_of(mode_id).system_message == "\n".join(lines)

    def test_the_task_runner_persona_keeps_the_users_wording(self):
        """The built-in reproduces the agent the user created for the lot workflow,
        byte for byte — trailing spaces included — plus the two lines that say how
        a task ends, which the file-based lot no longer answers."""
        expected = (
            "You are an experienced senior software engineering working on an "
            "active task from a task lot.\n"
            "You can use all available tools to accomplish the task that is "
            "given to you.\n"
            "* Always follow the given task instructions and trust it.\n"
            "* Do not make design choice of your own. \n"
            "* Do not make up features on your own. You must only add code to "
            "handle the provided task features.\n"
            "* When using tools, report feedback to the user as soon as you can.\n"
            "* Do not **overthing** and to not **overengineering** solutions to "
            "be implemented. Follow the *KISS* principle.\n"
            "* If a file is bigger than 2000 lines, try to figure out how to "
            "split it by refactoring the existing code without breaking the "
            "logic.\n"
            "* Always write unit test cases for the code you have provided.\n"
            "* During the session, if you find a BUG not related to your task, "
            "report it in a BUGS.md file at the root of the project.\n"
            "* Your task is a row in the lot: mark it `on_going` before you work, "
            "and mark it `done` once it is.\n"
            "* If you cannot finish it, say why in a task remark: an unmarked task "
            "is relaunched, and it ends `failed` once the retries are spent.\n"
            "* Definition of Done is: \n"
            "\n"
            "1) The feature is implemented, \n"
            "2) all tests are green."
        )
        assert mode_of(defaults.TASK_RUNNER_MODE_ID).system_message == expected

    def test_the_task_runner_persona_states_the_lot_rule(self):
        """What the runner reads is how its task closes: state, not a file move."""
        text = mode_of(defaults.TASK_RUNNER_MODE_ID).system_message
        assert "`on_going`" in text
        assert "`done`" in text
        assert "remark" in text
        assert "`failed`" in text

    def test_only_the_reserved_agent_carries_generated_blocks(self):
        builder = mode_of("todoBuilder")
        assert len(builder.instructions) == 1
        assert builder.instructions[0].strip()
        for mode in resolved()["modes"]:
            if mode.id != defaults.TODO_BUILDER_MODE_ID:
                assert mode.instructions == ()


class TestLotConventionsBlock:
    """The block that cannot be allowed to go stale: the runner enforces these."""

    def test_it_quotes_the_live_planning_constants(self):
        block = defaults.lot_conventions_block()
        assert str(planning_shared.MAX_TASKS_PER_LOT) in block
        assert str(planning_shared.MAX_DOCUMENTATION_BYTES) in block
        assert str(planning_shared.MAX_TASK_BYTES) in block
        for state in planning_shared.TASK_STATES:
            assert state in block

    def test_a_patched_constant_changes_the_text(self, monkeypatch):
        """The drift guard: pasting the numbers back in as literals fails here."""
        before = defaults.lot_conventions_block()
        monkeypatch.setattr(planning_shared, "MAX_TASKS_PER_LOT", 7)
        monkeypatch.setattr(planning_shared, "MAX_TASK_BYTES", 1234)
        after = defaults.lot_conventions_block()
        assert after != before
        assert "At most 7 tasks" in after
        assert "1234 bytes" in after
        # The values that were live when the *other* text was rendered are gone,
        # so the block is re-rendered per call rather than frozen at import.
        assert "At most 100 tasks" not in after

    def test_a_patched_documentation_cap_changes_the_text(self, monkeypatch):
        """The big picture's cap is the documentation cap, quoted live."""
        before = defaults.lot_conventions_block()
        monkeypatch.setattr(planning_shared, "MAX_DOCUMENTATION_BYTES", 4096)
        after = defaults.lot_conventions_block()
        assert after != before
        assert "4096 bytes" in after

    def test_it_states_the_positions_and_the_two_vocabularies(self):
        block = defaults.lot_conventions_block()
        assert "position 0" in block
        assert "from 1 upward" in block
        for status in planning_shared.DOCUMENTATION_STATUSES:
            assert status in block

    def test_it_says_done_is_the_row_saying_done(self):
        assert "its row says done" in defaults.lot_conventions_block()

    def test_it_names_no_file_and_no_move(self):
        """The block is about rows now: a move would be a rule nothing performs."""
        block = defaults.lot_conventions_block().lower()
        for word in ("move", "folder", "file path", "prefix"):
            assert word not in block, word

    def test_the_reserved_agent_carries_it(self):
        assert defaults.todo_builder_mode().instructions == (
            defaults.lot_conventions_block(),)

    def test_the_persona_points_at_the_block_it_does_not_restate(self):
        """The persona says "the lot conventions below"; the block is below it."""
        assert "conventions below" in defaults.todo_builder_mode().system_message
        assert "MAX_TASKS_PER_LOT" not in "\n".join(defaults.TODO_BUILDER_PERSONA)


#: The words the file-based lot used to teach. A prompt that still carries one of
#: them sends an agent looking for a file that no longer decides anything.
FILE_LOT_WORDS = ("`docs`", "docs/", "todos", "todos/", "done/", "`<prefix>",
                  "todos/done", "file has moved", "moved into")


#: The three personas the lot workflow runs on: the writer of the spec, the
#: builder of the lot, and the agent that executes one task of it.
LOT_PERSONAS = ("ARCHITECT_PERSONA", "TODO_BUILDER_PERSONA", "TASK_RUNNER_PERSONA")


class TestTheLotIsARowNotAFile:
    """The prose half of the retirement: no lot persona names a file or a move."""

    def _texts(self) -> dict[str, str]:
        texts = {
            attribute: "\n".join(persona_lines(attribute))
            for attribute in LOT_PERSONAS
        }
        texts["lot_conventions_block"] = defaults.lot_conventions_block()
        return texts

    def test_no_persona_and_no_block_teaches_the_file_convention(self):
        for name, text in self._texts().items():
            for word in FILE_LOT_WORDS:
                assert word not in text, f"{name} still says {word!r}"

    def test_no_lot_persona_names_a_folder(self):
        """A lot lives in the store now: a folder word would send it looking."""
        for name, text in self._texts().items():
            for word in ("folder", "directory", "subfolder", "dossier"):
                assert word not in text.lower(), f"{name} still says {word!r}"

    def test_the_architect_ends_drafting_with_a_lock(self):
        text = "\n".join(persona_lines("ARCHITECT_PERSONA"))
        assert "`ready`" in text
        assert "lock" in text.lower()

    def test_the_architect_relocks_after_a_revision(self):
        text = "\n".join(persona_lines("ARCHITECT_PERSONA"))
        assert "again" in text
        assert "revision past a lock" in text

    def test_the_architect_writes_through_the_planning_tools(self):
        text = "\n".join(persona_lines("ARCHITECT_PERSONA"))
        assert "planning tools" in text

    def test_the_todo_builder_writes_through_the_planning_tools(self):
        text = "\n".join(persona_lines("TODO_BUILDER_PERSONA"))
        assert "planning tools" in text
        assert "never a file" in text

    def test_the_block_names_the_task_states_the_runner_reads(self):
        block = defaults.lot_conventions_block()
        for state in planning_shared.TASK_STATES:
            assert state in block


#: The two personas whose text is **not** about the question tool, held verbatim:
#: a later edit that hands the affordance to one of them fails here. The lot
#: runner's text is pinned by its own test above.
FROZEN_PERSONAS = {
    "CHAT_PERSONA": (
        "You are a helpful assistant. You can answer questions of every kind, "
        "even some not related to the current project or unrelated to software "
        "engineering.",
        "If you have tools, you can use them to read files, fetch information "
        "from Internet, edit files, etc but **you must not edit, create new "
        "files in the current projects directory**.",
    ),
    "CODE_PERSONA": (
        "You are an experienced senior software engineering working on an active "
        "project workspace.",
        "You can use all available tools to accomplish the task that is given to "
        "you.",
        "* Always follow the given user instructions or the spec file provided.",
        "* Do not make design choice of your own. When a spec is provided, trust "
        "it and implement defined features. When there is a missing piece in "
        "user's provided instruction, ask for clarification but do not make up a "
        "design choice by your own.",
        "* Do not make up features on your own. You must only add code to handle "
        "the provided spec features or the set of instructions given by the user.",
        "* When using tools, report feedback to the user as soon as you can.",
        "* Do not **overthing** and to not **overengineering** solutions to be "
        "implemented. Follow the *KISS* principle.",
        "* If a file is bigger than 2000 lines, try to figure out how to split it "
        "by refactoring the existing code without breaking the logic.",
        "* Always write unit test cases for the code you have provided.",
        "* During the session, if you find a BUG not related to your task, report "
        "it at the end but do not try to fix it.",
        "* Definition of Done is: 1) The feature is implemented, 2) all tests are "
        "green.",
    ),
}


class TestOnlyTheArchitectIsToldAboutTheQuestion:
    """The habit is taught to one agent; the rest learn the tool from its
    description alone, so their prose stays as it was."""

    def _text(self, attribute: str) -> str:
        return "\n".join(persona_lines(attribute))

    def test_it_may_ask_one_question_and_carry_on_from_the_answer(self):
        text = self._text("ARCHITECT_PERSONA")
        assert interaction.TOOL_NAME in text
        assert "one question at a time" in text
        assert "instead of ending your turn" in text

    def test_it_is_told_the_tool_can_be_switched_off(self):
        """An affordance named without its absence is a promise the gates break."""
        text = self._text("ARCHITECT_PERSONA").lower()
        assert "switched off" in text
        assert "not offered" in text
        assert "in prose" in text

    def test_it_never_parks_the_user_on_an_answerable_question(self):
        text = self._text("ARCHITECT_PERSONA").lower()
        assert "never park" in text
        assert "specification or the code" in text

    def test_it_is_not_told_how_to_render_anything(self):
        """The contract is the tool's description: no screen, no caps, no shape."""
        text = self._text("ARCHITECT_PERSONA").lower()
        for word in ("json", "panel", "button", "option", str(interaction.MAX_OPTIONS)):
            assert word not in text, word

    def test_no_other_persona_names_the_tool(self):
        """The lot runner is never offered it, and nobody else needs the line."""
        for attribute, mode_id in PERSONA_TUPLES:
            if attribute != "ARCHITECT_PERSONA":
                assert interaction.TOOL_NAME not in self._text(attribute), mode_id

    def test_the_personas_that_learn_nothing_keep_their_text(self):
        for attribute, expected in FROZEN_PERSONAS.items():
            assert persona_lines(attribute) == list(expected), attribute


class TestPersonaProse:
    """Prose is the part of this feature a later edit rots without noticing."""

    def test_no_persona_is_over_half_the_byte_cap(self):
        cap = agent_modes.MAX_MODE_SYSTEM_MESSAGE_BYTES
        for attribute, mode_id in PERSONA_TUPLES:
            size = len("\n".join(persona_lines(attribute)).encode("utf-8"))
            assert size < cap // 2, f"{mode_id} persona is {size} bytes of {cap}"

    def test_an_editable_persona_stays_inside_its_line_budget(self):
        """The line budget the module sets for the personas a user rewrites.

        The app-owned persona is longer (it carries the whole lot discipline) and
        is bounded by the byte cap instead — the assertion above.

        The number is :data:`core.agent_modes.MAX_MODE_PERSONA_LINES`, not a
        literal here: the modes editor shows that same budget as the "remaining
        line cap" label under its persona field, and a budget spelled in two
        places is a budget one of them will contradict.
        """
        budget = agent_modes.MAX_MODE_PERSONA_LINES
        for attribute, mode_id in PERSONA_TUPLES:
            if mode_id == defaults.TODO_BUILDER_MODE_ID:
                continue
            lines = persona_lines(attribute)
            assert len(lines) <= budget, f"{mode_id} persona is {len(lines)} lines"

    def test_no_persona_claims_to_have_read_agents_md(self):
        """No persona names the instructions file — the block frames it.

        ``config.agent_instructions_block`` frames AGENTS.md as the project's own
        instructions, and every agent receives it, so a persona that names the
        *file* makes a claim about the working location it cannot verify and
        duplicates the thing the block already states.
        """
        for attribute, mode_id in PERSONA_TUPLES:
            joined = " ".join("\n".join(persona_lines(attribute)).split())
            assert "AGENTS.md" not in joined, f"{mode_id} persona names the file"

    def test_every_mode_mention_in_the_prose_is_a_label_the_code_defines(self):
        """A renamed label leaves stale prose behind; this is the tripwire."""
        labels = {
            defaults.CHAT_LABEL, defaults.CODE_LABEL, defaults.ARCHITECT_LABEL,
            defaults.TODO_BUILDER_LABEL,
        }
        mentioned = set()
        for attribute, _ in PERSONA_TUPLES:
            mentioned.update(MODE_MENTION_RE.findall(
                "\n".join(persona_lines(attribute))))
        assert mentioned, "no persona names its own agent — the framing is gone"
        assert mentioned <= labels, mentioned - labels

    def test_a_persona_never_hardcodes_a_mode_mention(self):
        """A *mode mention* in the prose interpolates the label constant.

        A mention — ``"<Label> mode"`` — is a claim about a dropdown entry, and a
        spelled-out one survives a rename as a lie. The names are read off the
        **source**, not the live objects: an f-string's interpolated value would
        hide the literal either way.
        """
        source = ast.parse(Path(defaults.__file__).read_text(encoding="utf-8"))
        wanted = {name for name, _ in PERSONA_TUPLES}
        tuples: dict[str, ast.Tuple] = {}
        for node in ast.walk(source):
            if (not isinstance(node, ast.AnnAssign)
                    or not isinstance(node.value, ast.Tuple)):
                continue
            target = node.target
            if isinstance(target, ast.Name) and target.id in wanted:
                tuples[target.id] = node.value
        # A vacuous pass is worse than no test: these are annotated assignments,
        # and a refactor that drops the annotations must not silence the check.
        assert set(tuples) == wanted, sorted(wanted - set(tuples))

        labels = [
            defaults.CHAT_LABEL, defaults.CODE_LABEL, defaults.ARCHITECT_LABEL,
            defaults.TODO_BUILDER_LABEL,
        ]
        for attribute, tuple_node in tuples.items():
            for element in tuple_node.elts:
                if isinstance(element, ast.Constant):
                    literal = str(element.value)
                elif isinstance(element, ast.JoinedStr):
                    literal = "".join(
                        part.value for part in element.values
                        if isinstance(part, ast.Constant)
                    )
                else:
                    continue
                for label in labels:
                    assert f"{label} mode" not in literal, (
                        f"{attribute} spells out the mention {label!r} mode; "
                        "interpolate the label constant instead")


class TestTheContentModuleIsStillCoreOnly:
    """It stays the words: no transport, no model, no second reader."""

    def test_it_reads_no_file_and_writes_none(self):
        source = Path(defaults.__file__).read_text(encoding="utf-8")
        tree = ast.parse(source)
        called = {
            node.func.attr
            for node in ast.walk(tree)
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
        }
        writers = {"write_text", "write_bytes", "mkdir", "makedirs", "unlink",
                   "open", "remove", "rename"}
        assert writers & called == set()
        assert "O_CREAT" not in source
        assert "ensure_agent_modes_file" not in source

    def test_it_imports_only_the_read_model_and_the_shared_rules(self):
        """The seam is ``agent_modes``, the lot's rules are ``planning_shared``.

        The pinned set names the package rather than each submodule, so the point
        is that no route, hub, model client or store module appears; the shared
        rules module lives outside ``src`` and is pure constants.
        """
        tree = ast.parse(Path(defaults.__file__).read_text(encoding="utf-8"))
        imported: set = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported.update(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.add(node.module)
        # The in-app imports are pinned exactly; everything else is the standard
        # library, which carries no transport and no model.
        assert {name for name in imported if "." in name} == {
            "src.core", "src.core.agent_modes",
        }
        assert "mcp_connectors" in imported
        forbidden = ("fastapi", "litellm", "src.api", "mcphub", "lsphub",
                     "termhub", "editorfs", "llmkit", "appdb", "batch")
        assert not any(any(part in name for part in forbidden) for name in imported)

    def test_the_read_model_is_the_only_thing_that_builds_the_shape(self):
        """``AgentMode`` comes from ``agent_modes``: no local copy of the dataclass."""
        source = Path(defaults.__file__).read_text(encoding="utf-8")
        assert "@dataclass" not in source
        assert defaults.AgentMode is agent_modes.AgentMode

    def test_the_words_have_exactly_one_home_in_the_tree(self):
        """No second copy of a persona line or the conventions.

        A paste somewhere else is a second source of truth that drifts on the next
        edit, so the longest literals the module holds may appear in this file and
        nowhere else under ``src/``.
        """
        own_path = Path(defaults.__file__).resolve()
        src_root = own_path.parent.parent
        own = own_path.relative_to(src_root).as_posix()

        own_source = own_path.read_text(encoding="utf-8")
        tree = ast.parse(own_source)
        doc_nodes = {
            id(node.body[0].value)
            for node in ast.walk(tree)
            if isinstance(node, (ast.Module, ast.FunctionDef, ast.ClassDef))
            and node.body
            and isinstance(node.body[0], ast.Expr)
            and isinstance(node.body[0].value, ast.Constant)
            and isinstance(node.body[0].value.value, str)
        }
        literals = sorted(
            (node.value for node in ast.walk(tree)
             if isinstance(node, ast.Constant) and isinstance(node.value, str)
             and len(node.value) > 60 and id(node) not in doc_nodes),
            key=len,
            reverse=True,
        )
        probes = [value for value in literals if value in own_source][:8]
        assert probes, "the module holds no findable long literals to probe for"

        haystacks = {
            path.relative_to(src_root).as_posix(): path.read_text(encoding="utf-8")
            for path in list(src_root.rglob("*.py")) + list(src_root.rglob("*.json"))
            if "__pycache__" not in path.parts
        }
        assert own in haystacks
        for probe in probes:
            holders = [name for name, text in haystacks.items() if probe in text]
            assert holders == [own], f"{probe[:40]!r} also lives in {holders}"

    def test_its_self_check_refuses_a_persona_over_the_cap(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        """The import-time guarantee is a real check, not a sentence."""
        monkeypatch.setattr(agent_modes, "MAX_MODE_SYSTEM_MESSAGE_BYTES", 64)
        try:
            with pytest.raises(ValueError, match="chat persona"):
                defaults._self_check()
        finally:
            monkeypatch.undo()
        defaults._self_check()

    def test_its_self_check_refuses_a_reserved_agent_that_is_not_readonly(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        """D4 as a content rule: the app-owned agent cannot be editable."""
        original = defaults.todo_builder_mode
        monkeypatch.setattr(
            defaults, "todo_builder_mode",
            lambda: agent_modes.AgentMode(
                id=defaults.TODO_BUILDER_MODE_ID,
                label=defaults.TODO_BUILDER_LABEL,
                system_message=defaults.todo_builder_persona(),
                mcptools=True,
                lsptools=False,
                readonly=False,
            ),
        )
        try:
            with pytest.raises(ValueError, match="readonly"):
                defaults._self_check()
        finally:
            monkeypatch.setattr(defaults, "todo_builder_mode", original)
        defaults._self_check()