"""What an agent row contributes to a turn: its persona, its mode, its tools."""

from pathlib import Path
from typing import Any

import pytest

from src.api import routes
from src.api.routes import chat as api_chat
from src.core import agent_modes, skills
from src.core import agent_modes_defaults as modes_defaults
from src.core import chat as chat_core
from src.core.models import DEFAULT_LLM_SYSPROMPT
from tests.chat import support
from tests.chat.support import add_agent, sse_events, write_skill
from tests.chat.support import pinned_home as _pinned_home
from tests.conftest import NO_HUB, set_workspace_hubs


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, answering turns from one configured endpoint."""
    yield from support.client(monkeypatch, tmp_path)


@pytest.fixture
def pinned_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Re-exported so a case can ask for it by name; the body is shared."""
    yield from _pinned_home(tmp_path, monkeypatch)


class TestAgentModePromptAssembly:
    """The resolved agent's words reach ``POST /api/chat``'s system message.

    The agents are rows now, so the persona a turn runs as is the row the route
    read — created through the very route the dialog uses, which is what makes
    this the request path rather than a mock of it. The stub records the
    ``stream_chat`` kwargs, where the substitution happens; the six-part *order*
    belongs to ``core.chat`` and is pinned in ``TestStreamChat`` above.
    """

    @pytest.fixture
    def mode_client(self, client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
        """``client`` on a scratch workspace with AGENTS.md, plus the stub's kwargs."""
        (tmp_path / "AGENTS.md").write_text("# rules\n\nUse pytest.\n", encoding="utf-8")
        seen: dict[str, Any] = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None,
                 agent_instructions=None, skills_instructions=None,
                 mode_instructions=None, **tools):
            seen.clear()
            seen["sysprompt"] = sysprompt
            seen["agent_instructions"] = agent_instructions
            seen["skills_instructions"] = skills_instructions
            if mode_instructions is not None:
                seen["mode_instructions"] = mode_instructions
            seen.update(tools)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        yield client, tmp_path, seen

    @staticmethod
    def _post(client, agent: str = "builder") -> None:
        response = client.post(
            "/api/chat",
            json={"messages": [{"role": "user", "content": "hi"}],
                  "agentMode": agent},
        )
        assert response.status_code == 200

    def test_the_persona_replaces_the_configured_prompt(self, mode_client):
        client, _root, seen = mode_client
        add_agent(client, "builder", "Builder", systemMessage="PERSONA TEXT")
        self._post(client)
        assert seen["sysprompt"] == "PERSONA TEXT"
        # D8: alternatives, never stacked — the model's own prompt is gone.
        assert DEFAULT_LLM_SYSPROMPT not in seen["sysprompt"]

    def test_an_empty_persona_falls_back_to_the_configured_prompt(
        self, mode_client
    ):
        # The escape hatch, as a supported path: an empty persona restores the
        # pre-agent behaviour with no code change.
        client, _root, seen = mode_client
        add_agent(client, "builder", "Builder", systemMessage="")
        self._post(client)
        assert seen["sysprompt"] == DEFAULT_LLM_SYSPROMPT

    def test_a_missing_persona_is_the_same_fallback(self, mode_client):
        client, _root, seen = mode_client
        add_agent(client, "builder", "Builder")
        self._post(client)
        assert seen["sysprompt"] == DEFAULT_LLM_SYSPROMPT

    def test_an_agent_without_blocks_keeps_the_call_shape(self, mode_client):
        # ``mode_instructions`` is passed only when the agent has blocks (the
        # conditional shape already used for ``batch_instructions``), so every
        # ordinary chat request is unaffected.
        client, _root, seen = mode_client
        add_agent(client, "builder", "Builder", systemMessage="PERSONA")
        self._post(client)
        assert "mode_instructions" not in seen

    def test_the_app_owned_agent_blocks_reach_the_call(self, mode_client):
        # Only the app-owned agent carries blocks; it is a real row, so picking
        # it is the supported path rather than a monkeypatch.
        client, _root, seen = mode_client
        self._post(client, modes_defaults.TODO_BUILDER_MODE_ID)
        assert seen["mode_instructions"] == "\n\n".join(
            modes_defaults.todo_builder_mode().instructions
        )
        assert modes_defaults.lot_conventions_block() in seen["mode_instructions"]

    def test_the_project_instructions_arrive_for_a_tools_off_agent(
        self, mode_client
    ):
        # AGENTS.md is unconditional. An agent with both hub flags false still
        # gets the project block.
        client, root, seen = mode_client
        add_agent(client, "builder", "Builder", systemMessage="PERSONA TEXT",
                  mcpEnable=False, lspEnable=False)
        self._post(client)
        assert seen["agent_instructions"].endswith("Use pytest.")
        assert f"project root is {root}" in seen["agent_instructions"]

    def test_the_agent_is_resolved_per_request(self, mode_client):
        # Hot edit, no cache layer: the persona of the *next* turn of a
        # conversation is the row says now (D11).
        client, _root, seen = mode_client
        add_agent(client, "builder", "Builder", systemMessage="PERSONA ONE")
        self._post(client)
        assert seen["sysprompt"] == "PERSONA ONE"
        assert client.post("/api/agents/save", json={
            "id": "builder", "systemMessage": "PERSONA TWO",
        }).status_code == 200
        self._post(client)
        assert seen["sysprompt"] == "PERSONA TWO"

    def test_a_damaged_store_still_chats_on_what_it_can_render(self, mode_client):
        """D7 on the request path: a bad row costs the user that agent, not the turn.

        The store's agent read never raises (task 03), so a row the reader cannot
        render is reported and the rest stand — a chat turn naming a *good* agent
        still runs.
        """
        from src.core import appdb

        client, _root, seen = mode_client
        conn = appdb.connection()
        conn.execute("UPDATE agents SET label = '' WHERE id = 'architect'")
        self._post(client, "code")
        assert seen["sysprompt"] == "\n".join(modes_defaults.CODE_PERSONA)

    def test_nothing_anywhere_can_suppress_the_project_instructions(self):
        # The invariant, stated as a test: AGENTS.md is always injected.
        # Neither the core, the agent vocabulary nor a request body carries a
        # knob for it, so no caller — a later feature or a hand-edited row —
        # can ask for a conversation without them.
        #
        # The skills catalogue (skl-04) is the **first conditional block on this
        # rail**, and this case's whole technique is reading the route for a
        # conditional shape — so it is worth stating what it actually forbids.
        # The §5.19 gate is a *server-computed precondition*, not a suppression
        # knob: it is derived from the tool set the turn was already given by the
        # three admission gates, so no request body, no stored row and no caller
        # can forge it (ask for a catalogue on a turn that cannot read a file) or
        # waive it (hide one from a turn that can). And no parameter anywhere —
        # in ``stream_chat``, in the route or in ``ChatIn`` — asks for or
        # suppresses a catalogue: the route forwards the server's own text, and
        # ``""`` is that text's "nothing to inject" answer. A precondition the
        # server computes and a switch the caller holds are different kinds of
        # thing, and only the second is what this case is written to catch.
        import inspect

        def suppressed_names(names) -> list:
            """Any name that reads like a switch over the instruction blocks."""
            out = []
            for name in names:
                lowered = name.lower()
                if (
                    "agents_md" in lowered
                    or "agentsmd" in lowered
                    or lowered.startswith(("include_", "without_", "skip_", "no_", "suppress_"))
                ):
                    out.append(name)
            return sorted(out)

        assert suppressed_names(chat_core.stream_chat.__code__.co_varnames) == []
        # Still empty with the skills block on the rail: ``skills_instructions``
        # matches none of those prefixes, and no ``ChatIn`` field was added for
        # it (§5.20) — the vocabulary check passes because the request model is
        # byte-for-byte what it was.
        assert suppressed_names(routes.ChatIn.model_fields) == []
        # And no field of the request body mentions skills at all, in any
        # spelling: the block has no client-facing switch.
        assert [name for name in routes.ChatIn.model_fields
                if "skill" in name.lower()] == []
        # The instruction arguments are the only injection points, and each is
        # appended to the system message, never allowed to replace it: the route
        # passes ``agent_instructions=agent_instructions_block()`` with no
        # condition anywhere around it. ``skills_instructions`` is named here
        # explicitly, so a fifth instruction argument is a deliberate edit to
        # this assertion and not an accident (spec §10).
        params = list(inspect.signature(chat_core.stream_chat).parameters)
        assert [p for p in params if "instructions" in p] == [
            "agent_instructions", "skills_instructions",
            "mode_instructions", "batch_instructions",
        ]
        route_source = inspect.getsource(api_chat)
        # Exactly one call site, passed unconditionally — never through the
        # conditional-kwarg shape the two optional blocks use.
        assert route_source.count(
            "agent_instructions=agent_instructions_block(),") == 1
        assert '"agent_instructions"' not in route_source
        # The same for the catalogue: one unconditional keyword whose value is
        # the server's own string, never a conditional-kwarg shape and never a
        # boolean.
        assert route_source.count("skills_instructions=skills_block,") == 1
        assert '"skills_instructions"' not in route_source

    def test_the_six_parts_arrive_in_order_through_the_route(
        self, mode_client, monkeypatch
    ):
        """End to end, six parts: persona → notice → AGENTS.md → skills → blocks → lot.

        Extended (not replaced) by skl-04: this is the case spec §10 tells the
        skills task to widen, because §5.16 inserts the catalogue between
        ``AGENTS.md`` and the mode's blocks — so the six parts are asserted in
        order, and the count is asserted too. The stub above only sees the
        kwargs; this lets the *real* ``stream_chat`` run (with the LLM client
        seam stubbed) so the assertion is on the system message that would leave
        the process, with a persona, a skill, blocks and ``batchContext`` all in
        play at once.
        """
        client, root, _seen = mode_client
        # A real skill in the request's own workspace, so the block the route
        # renders comes from the same scan a turn gets. The user scope is pinned
        # empty by ``pinned_home`` (an override of skl-06's autouse guard, which
        # already keeps every test off this machine's home).
        write_skill(root, "pdf-processing", description="Handles PDF files.")

        class Hub:
            def status(self):
                return []

            def active_tool_defs(self, ids):
                return ([{"type": "function", "function": {"name": "read_file"}}],
                        {"read_file": "console"})

            def call_tool_sync(self, cid, name, args):
                return "ok"

        # The double rides on the workspace this fixture pinned, because that is
        # the folder the request is answered about (clws-06).
        set_workspace_hubs(client.app, root, mcp=Hub())
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: ["console"])
        captured: dict[str, Any] = {}
        monkeypatch.setattr(api_chat, "stream_chat", chat_core.stream_chat)
        monkeypatch.setattr(
            "src.core.chat.stream_completion",
            lambda **kwargs: captured.update(kwargs) or iter([]),
        )
        # An agent of the same shape as the app-owned one — persona plus blocks
        # — with a persona that does not use the word "tool", so the notice is
        # expected (its own behaviour is pinned in TestStreamChat above).
        monkeypatch.setattr(
            routes.agent_modes, "resolve_mode",
            lambda mode_id: (agent_modes.AgentMode(
                id="builder", label="Builder", system_message="PERSONA TEXT",
                mcptools=True, lsptools=False, readonly=True,
                instructions=("MODE BLOCKS", "SECOND MODE BLOCK"),
            ), []),
        )
        response = client.post("/api/chat", json={
            "messages": [{"role": "user", "content": "hi"}],
            "agentMode": "builder",
            "batchContext": "The lot: tasks 1 to 8.",
        })
        assert response.status_code == 200
        content = captured["messages"][0]["content"]
        parts = [
            content.index("PERSONA TEXT"),
            content.index(chat_core.TOOL_NOTICE.strip()),
            content.index("# rules"),
            content.index("pdf-processing"),
            content.index("MODE BLOCKS\n\nSECOND MODE BLOCK"),
            content.index("The lot: tasks 1 to 8."),
        ]
        assert parts == sorted(parts)
        assert len(set(parts)) == 6
        # The catalogue is the §5.16 block, not a stray mention: it carries the
        # path the model is meant to open, in the workspace the request named.
        assert str(root.joinpath(*skills.SKILLS_ROOT_PARTS)) in content



class TestChatMcpFilter:
    """``mcpEnabled`` (Chat tab conversation toggles) intersects the active ids."""

    class RecordingManager:
        installed = True

        def __init__(self):
            self.requested_ids = None

        def status(self):
            return []

        def active_tool_defs(self, ids):
            self.requested_ids = list(ids)
            tools = [
                {"type": "function", "function": {"name": f"use_{cid}"}}
                for cid in ids
            ]
            return tools, {f"use_{cid}": cid for cid in ids}

        def call_tool_sync(self, cid, name, args):
            return "ok"

    @pytest.fixture
    def mcp_setup(self, client, monkeypatch):
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: ["alpha", "beta"])
        manager = self.RecordingManager()
        set_workspace_hubs(client.app, client.root, mcp=manager)

        seen = {}

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, api_key="none", sysprompt=None, **kwargs):
            seen.update(kwargs)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        return client, manager, seen

    @staticmethod
    def _post(client, extra=None):
        body = {"messages": [{"role": "user", "content": "hi"}]}
        body.update(extra or {})
        response = client.post("/api/chat", json=body)
        assert response.status_code == 200
        return response

    def test_mcp_enabled_intersects_active_ids(self, mcp_setup):
        client, manager, seen = mcp_setup
        self._post(client, {"mcpEnabled": ["beta"]})
        assert manager.requested_ids == ["beta"]
        assert seen["tool_servers"] == {"use_beta": "beta"}

    def test_mcp_enabled_absent_keeps_all_active(self, mcp_setup):
        client, manager, seen = mcp_setup
        self._post(client)
        assert manager.requested_ids == ["alpha", "beta"]
        assert set(seen["tool_servers"]) == {"use_alpha", "use_beta"}

    def test_empty_mcp_enabled_disables_all_tools(self, mcp_setup):
        client, manager, seen = mcp_setup
        self._post(client, {"mcpEnabled": []})
        assert manager.requested_ids == []
        # No tools at all: the no-MCP stream_chat call shape is preserved.
        assert "tools" not in seen

    def test_unknown_ids_are_dropped_by_the_intersection(self, mcp_setup):
        client, manager, _seen = mcp_setup
        self._post(client, {"mcpEnabled": ["beta", "gone_mcp"]})
        assert manager.requested_ids == ["beta"]

    def test_mcp_enabled_wrong_type_returns_422(self, mcp_setup):
        client, _manager, _seen = mcp_setup
        response = client.post(
            "/api/chat",
            json={"messages": [{"role": "user", "content": "hi"}],
                  "mcpEnabled": "beta"},
        )
        assert response.status_code == 422


class TestAgentModeToolGate:
    """am-05: the mode's two booleans decide whether a hub reaches the *model*.

    Three levels gate the tool loop and they only ever **intersect** (D4):
    Settings (``_active_connector_ids`` / ``_active_server_ids``), the mode
    (``mcptools`` / ``lsptools``) and the conversation (``mcpEnabled`` /
    ``lspEnabled``). ``_chat_tool_kwargs`` is where they meet, so most of what
    is asserted here is the kwargs dict the route hands ``stream_chat`` —
    including the one assertion that is the requirement rather than a detail:
    a gated request has **no ``tools`` key at all**, never ``tools=[]``, which
    is a different request to an OpenAI-compatible server.
    """

    class HubSetStub:
        """Just enough of a ``HubSet`` for the two hub lookups.

        ``_chat_tool_kwargs`` takes the **workspace's** set rather than a request
        (clws-06): which folder a turn is about is the caller's answer, so the
        helper only ever reaches ``.mcp`` and ``.lsp`` on what it is handed.
        """

        def __init__(self, mcp, lsp):
            self.mcp = mcp
            self.lsp = lsp

    class Hub:
        """Answers ``active_tool_defs`` from the ids it was *given*, as MCP does."""

        installed = True

        def __init__(self):
            self.requested_ids: list[list[str]] = []

        def status(self):
            return []

        def active_tool_defs(self, ids):
            self.requested_ids.append(list(ids))
            tools = [
                {"type": "function", "function": {"name": f"use_{cid}"}}
                for cid in ids
            ]
            return tools, {f"use_{cid}": cid for cid in ids}

        def call_tool_sync(self, cid, name, args, timeout=30.0):
            return "ok"

    @staticmethod
    def _mode(mcptools: bool, lsptools: bool) -> agent_modes.AgentMode:
        return agent_modes.AgentMode(
            id="gated", label="Gated", system_message="PERSONA",
            mcptools=mcptools, lsptools=lsptools,
        )

    @pytest.fixture
    def hubs(self, client, monkeypatch):
        """Both hubs live and Settings-activated; nothing is mode-gated yet."""
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: ["console"])
        monkeypatch.setattr(routes.turn, "_active_server_ids", lambda: ["pyright"])
        mcp, lsp = self.Hub(), self.Hub()
        # No pool involvement: these cases call ``_chat_tool_kwargs`` directly and
        # hand it the workspace's set, so the two doubles are the whole world the
        # helper sees (clws-06 moved the lookup out of the helper and into its
        # caller).
        return client, mcp, lsp

    @staticmethod
    def _names(kwargs) -> list[str]:
        return [d["function"]["name"] for d in kwargs.get("tools", [])]

    def test_both_flags_false_leaves_no_tools_key_at_all(self, hubs):
        client, mcp, lsp = hubs
        # The connector is Settings-activated *and* ticked in the conversation;
        # the mode still takes it away, and it does so by emptying the list the
        # hub is asked for — no tool definition is ever serialised.
        kwargs = routes._chat_tool_kwargs(
            self.HubSetStub(mcp, lsp), ["console"], ["pyright"],
            mode=self._mode(False, False),
        )
        assert kwargs == {}
        assert mcp.requested_ids == [[]] and lsp.requested_ids == [[]]
        # The requirement, stated as the assertion: no ``tools`` **key**, never
        # ``tools == []`` — the LLM client forwards what it is handed, and an
        # empty array is a different request to an OpenAI-compatible server.
        assert "tools" not in kwargs
        assert "tool_executor" not in kwargs
        assert "tool_servers" not in kwargs
        # The iteration cap belongs to the tool loop, so gating the only hub
        # that had tools must not leave one behind (the LSP-only branch of the
        # merge is where it would leak from).
        assert "max_tool_iterations" not in kwargs

    def test_gating_the_only_hub_with_tools_drops_the_iteration_cap(self, hubs,
                                                                   monkeypatch):
        # Only MCP has tools here, and the mode closes it. The merge's LSP-only
        # branch (``{**lsp_kwargs, "max_tool_iterations": …}``) must not fire for
        # an empty ``lsp_kwargs``: the request has no tool loop at all, so a cap
        # alone would be a ``stream_chat`` call shape no hub asked for.
        client, mcp, lsp = hubs
        monkeypatch.setattr(routes.turn, "_active_server_ids", lambda: [])
        kwargs = routes._chat_tool_kwargs(
            self.HubSetStub(mcp, lsp), ["console"], mode=self._mode(False, True)
        )
        assert kwargs == {}
        assert mcp.requested_ids == [[]]
        assert lsp.requested_ids == [[]]
        for key in ("tools", "tool_executor", "tool_servers",
                    "max_tool_iterations"):
            assert key not in kwargs

    def test_mcp_gate_leaves_the_lsp_hub_alone(self, hubs):
        client, mcp, lsp = hubs
        kwargs = routes._chat_tool_kwargs(
            self.HubSetStub(mcp, lsp), ["console"], ["pyright"],
            mode=self._mode(False, True),
        )
        assert mcp.requested_ids == [[]]
        assert lsp.requested_ids == [["pyright"]]
        # One hub off, the other still whole — the gate is per hub, not global.
        assert self._names(kwargs) == ["use_pyright"]
        assert kwargs["tool_servers"] == {"use_pyright": "pyright"}

    def test_lsp_gate_leaves_the_mcp_hub_alone(self, hubs):
        client, mcp, lsp = hubs
        kwargs = routes._chat_tool_kwargs(
            self.HubSetStub(mcp, lsp), ["console"], ["pyright"],
            mode=self._mode(True, False),
        )
        assert lsp.requested_ids == [[]]
        assert mcp.requested_ids == [["console"]]
        assert self._names(kwargs) == ["use_console"]

    def test_a_mode_flag_cannot_grant_a_settings_disabled_hub(self, hubs,
                                                             monkeypatch):
        # The invariant a future "let the mode pick the connectors" refactor
        # would break: the mode only ever *narrows*, so both flags being true
        # hands the model nothing that Settings unticked.
        client, mcp, lsp = hubs
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: [])
        monkeypatch.setattr(routes.turn, "_active_server_ids", lambda: [])
        kwargs = routes._chat_tool_kwargs(
            self.HubSetStub(mcp, lsp), mode=self._mode(True, True)
        )
        assert kwargs == {}
        assert mcp.requested_ids == [[]]
        assert lsp.requested_ids == [[]]

    def test_a_conversation_toggle_still_narrows_a_mode_open_hub(self, hubs,
                                                                monkeypatch):
        # Settings stays the authority at the finest level too: an open mode
        # does not re-tick a connector this thread switched off.
        client, mcp, lsp = hubs
        monkeypatch.setattr(routes.turn, "_active_connector_ids",
                            lambda: ["alpha", "beta"])
        kwargs = routes._chat_tool_kwargs(
            self.HubSetStub(mcp, lsp), ["beta"], [], mode=self._mode(True, False)
        )
        assert mcp.requested_ids == [["beta"]]
        assert lsp.requested_ids == [[]]
        assert self._names(kwargs) == ["use_beta"]
        # …and a thread that switches the last one off ends with no tools, even
        # though its mode opens the hub (the empty list means "nothing in it",
        # which is what the mode gate relies on too).
        kwargs = routes._chat_tool_kwargs(
            self.HubSetStub(mcp, lsp), [], [], mode=self._mode(True, True)
        )
        assert kwargs == {}

    def test_mode_none_keeps_the_pre_feature_call_shape(self, hubs, tmp_path, monkeypatch):
        # The regression guard: every call site that existed before the feature
        # (and every existing test in this file) sees exactly the kwargs it saw
        # then — same keys, same merged tool list, same cap.
        from tests.conftest import neutralise_store

        client, mcp, lsp = hubs
        # The cap is the resolved agent's own column now (D9), not the env key.
        neutralise_store(monkeypatch, tmp_path, maxToolIteration=7)
        from src.core import appdb
        agent, _findings = appdb.resolve_agent("code")
        request = self.HubSetStub(mcp, lsp)
        without = routes._chat_tool_kwargs(request, agent=agent)
        with_mode = routes._chat_tool_kwargs(
            request, mode=self._mode(True, True), agent=agent
        )
        # ``mcp_tool_names`` is the §5.19 gate's own bookkeeping: the merge
        # records which admitted tools are MCP's, and the route pops the key
        # before ``stream_chat`` sees the dict (pinned by
        # ``TestTheSkillsCatalogueRidesTheSystemMessage``). Every key the loop
        # itself consumes is exactly what it was.
        assert set(without) == {
            "tools", "tool_executor", "tool_servers", "max_tool_iterations",
            "uncapped_tool_names", "mcp_tool_names",
        }
        assert without["max_tool_iterations"] == 7
        assert self._names(without) == ["use_console", "use_pyright"]
        assert without["tool_servers"] == {
            "use_console": "console", "use_pyright": "pyright",
        }
        # The merged shape names the LSP tools as the uncapped ones, so the
        # loop only counts the MCP round against the cap (that knob is MCP's).
        assert without["uncapped_tool_names"] == {"use_pyright"}
        assert self._names(with_mode) == self._names(without)
        assert set(with_mode) == set(without)
        # Both hubs really did merge, so the cases above are removing something.
        assert without["tool_executor"]("use_pyright", {}) == "ok"

    # -- the same verdict, through ``POST /api/chat`` --------------------------

    @pytest.fixture
    def route_client(self, client, tmp_path: Path, monkeypatch):
        """Real ``stream_chat`` on a scratch workspace; the seam is the spy."""
        (tmp_path / "AGENTS.md").write_text("# rules\n\nUse pytest.\n", encoding="utf-8")
        hub = self.Hub()
        # The double goes on **this** workspace's set: the client names this
        # folder on every request (clws-02), so this is the answered folder.
        set_workspace_hubs(client.app, tmp_path, mcp=hub)
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: ["console"])
        captured: dict[str, Any] = {}
        monkeypatch.setattr(api_chat, "stream_chat", chat_core.stream_chat)
        monkeypatch.setattr(
            "src.core.chat.stream_completion",
            lambda **kwargs: captured.update(kwargs) or iter([]),
        )
        yield client, tmp_path, hub, captured

    def test_a_tools_off_agent_reaches_the_llm_client_with_no_tools(
        self, route_client):
        client, _root, hub, captured = route_client
        add_agent(client, "builder", "Builder", systemMessage="PERSONA TEXT",
                  mcpEnable=False, lspEnable=False)
        response = client.post(
            "/api/chat",
            json={"messages": [{"role": "user", "content": "hi"}],
                  "agentMode": "builder", "mcpEnabled": ["console"]},
        )
        assert response.status_code == 200
        assert hub.requested_ids == [[]]
        # Nothing reaches the LLM client as tools. The client turns an absent/
        # empty ``tools`` into a request body with no ``tools`` key at all
        # (pinned in ``tests/test_llmkit_client.py``), so this is the same
        # requirement, asserted at the seam the route now feeds.
        assert not captured.get("tools")
        # D3: with no tools in play, the notice is not appended either — the
        # prompt and the affordance cannot disagree.
        assert chat_core.TOOL_NOTICE.strip() not in captured["messages"][0]["content"]
        # AGENTS.md is unaffected by the gate (am-00's invariant).
        assert "# rules" in captured["messages"][0]["content"]

    def test_a_tools_on_agent_keeps_the_tools_and_the_notice(self, route_client):
        # Same request, same persona, one flipped flag: the tool array and the
        # notice are both back, which is what makes the test above about the
        # agent rather than about the persona's wording.
        client, _root, hub, captured = route_client
        add_agent(client, "builder", "Builder", systemMessage="PERSONA TEXT",
                  mcpEnable=True, lspEnable=False)
        response = client.post(
            "/api/chat",
            json={"messages": [{"role": "user", "content": "hi"}],
                  "agentMode": "builder", "mcpEnabled": ["console"]},
        )
        assert response.status_code == 200
        assert hub.requested_ids == [["console"]]
        assert self._names(captured) == ["use_console"]
        assert chat_core.TOOL_NOTICE.strip() in captured["messages"][0]["content"]

    def test_the_shipped_chat_agent_is_a_tools_off_agent(self, route_client,
                                                        monkeypatch):
        # am-00's two ``chat`` bullets against the agents users actually get: the
        # persona's "you have no tools here" is a fact about the request, not a
        # request, and it comes from the seeded row rather than a hand-written
        # one.
        chat = next(
            mode for mode in modes_defaults.default_modes()
            if mode.id == modes_defaults.CHAT_MODE_ID
        )
        assert (chat.mcptools, chat.lsptools) == (False, False)
        client, _root, hub, captured = route_client
        monkeypatch.setattr(routes.turn, "_active_server_ids", lambda: ["pyright"])
        set_workspace_hubs(client.app, _root, lsp=self.Hub())
        response = client.post(
            "/api/chat",
            json={"messages": [{"role": "user", "content": "hi"}],
                  "agentMode": modes_defaults.CHAT_MODE_ID,
                  "mcpEnabled": ["console"], "lspEnabled": ["pyright"]},
        )
        assert response.status_code == 200
        # No tool definition reaches the seam in any shape, and no iteration
        # cap reaches ``stream_chat`` at all.
        assert not captured.get("tools")
        assert "max_tool_iterations" not in captured
        system = captured["messages"][0]["content"]
        assert chat_core.TOOL_NOTICE.strip() not in system
        assert "PERSONA" not in system  # the real persona, not a stub's


class TestTheSkillsCatalogueRidesTheSystemMessage:
    """skl-04: the §5.19 gate, the route's one call site, and §5.18's freshness.

    Every case here is over the real ``POST /api/chat`` with the hubs stubbed the
    way the neighbouring classes stub them, because the gate is a fact about the
    tool set the *route* resolved: a unit test of the helper alone could not tell
    a turn that survived the three admission gates from one that only has a
    connector declared. The scan is spied on rather than stubbed, so "the gate is
    evaluated **before** the scan" (§5.19) is an assertion about the file system
    being touched, not about a return value.

    Hermeticity: each case plants its skills in its own throw-away workspace and
    pins the user scope at an empty throw-away home (``pinned_home``). skl-06's
    autouse guard now keeps every test off this machine's home; these cases keep
    their own pin because they assert an *empty* user root and so name the folder
    the guard moved — an ordinary override of it.
    """

    class Hub:
        """Answers ``active_tool_defs`` from the ids it is given, as both hubs do.

        ``tools_available=False`` is the §5.19 "declared and enabled but never
        started" connector: Settings activates its id and the conversation ticks
        it, yet it offers no tool, so it must not earn a catalogue.
        """

        installed = True

        def __init__(self, tools_available: bool = True):
            self.tools_available = tools_available
            self.requested_ids: list[list[str]] = []

        def status(self):
            return []

        def active_tool_defs(self, ids):
            self.requested_ids.append(list(ids))
            if not self.tools_available:
                return [], {}
            tools = [
                {"type": "function", "function": {"name": f"use_{cid}"}}
                for cid in ids
            ]
            return tools, {f"use_{cid}": cid for cid in ids}

        def call_tool_sync(self, cid, name, args, timeout=30.0):
            return "ok"

    @pytest.fixture
    def turn(self, client, tmp_path: Path, monkeypatch):
        """A scratch workspace, a recording stub, and a spy on the scan."""
        (tmp_path / "AGENTS.md").write_text("# rules\n\nUse pytest.\n", encoding="utf-8")
        seen: dict[str, Any] = {}
        scans: list[int] = []

        real_scan = skills.scan

        def spy_scan():
            # Counts the scans the *route* asks for; the real scan still runs, so
            # the block a case asserts on is the one the module rendered.
            scans.append(1)
            return real_scan()

        # The route reaches the scan through the module, so patching the module
        # attribute is patching what the route calls.
        monkeypatch.setattr(skills, "scan", spy_scan)

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, skills_instructions=None,
                 mode_instructions=None, **tools):
            seen.clear()
            seen["agent_instructions"] = agent_instructions
            seen["skills_instructions"] = skills_instructions
            seen.update(tools)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        # Settings activates one connector and no language server, so a case that
        # wants an LSP-only turn says so itself and the default is the MCP one.
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: ["console"])
        monkeypatch.setattr(routes.turn, "_active_server_ids", lambda: [])
        yield client, tmp_path, seen, scans

    @staticmethod
    def _post(client, **extra) -> None:
        body = {"messages": [{"role": "user", "content": "hi"}]}
        body.update(extra)
        response = client.post("/api/chat", json=body)
        assert response.status_code == 200, response.text

    # -- the gate says yes -------------------------------------------------------

    def test_the_gate_reads_the_recorded_names_and_no_hub_at_all(self):
        """The helper's own contract, with nothing to look a hub up in.

        It takes the kwargs dict and nothing else, so "it must **not re-run the
        hub lookup**" (§5.19) is a fact of its signature: the three answers below
        are the three the route relies on, and an empty dict is what a tools-off
        agent's mode gate leaves behind.
        """
        assert routes.turn_can_open_a_file({}) is False
        assert routes.turn_can_open_a_file(
            {"tool_servers": {"lsp_pyright_hover": "pyright"}}
        ) is False
        assert routes.turn_can_open_a_file(
            {routes.MCP_TOOL_NAMES_KWARG: set()}
        ) is False
        assert routes.turn_can_open_a_file(
            {routes.MCP_TOOL_NAMES_KWARG: {"read_file"}}
        ) is True

    def test_an_mcp_capable_turn_gets_the_catalogue(self, turn):
        client, root, seen, scans = turn
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        hub = self.Hub()
        set_workspace_hubs(client.app, root, mcp=hub)
        self._post(client)  # ``code``: both hub flags open
        assert seen["skills_instructions"].startswith(skills.CATALOGUE_HEADING)
        assert "pdf-processing" in seen["skills_instructions"]
        # The path the model is told to open is the workspace's own (§5.11).
        assert str(root.joinpath(*skills.SKILLS_ROOT_PARTS)) in seen["skills_instructions"]
        assert scans == [1]
        # The hub was consulted **once** for the turn: the gate answers from the
        # recorded names, never from a second lookup that could disagree.
        assert hub.requested_ids == [["console"]]
        # The gate's own data is the merge's bookkeeping, not a keyword: the route
        # pops it, so nothing the helper read arrives in the splat.
        assert "mcp_tool_names" not in seen

    def test_the_gate_data_never_reaches_stream_chat_as_a_keyword(self, turn,
                                                                 monkeypatch):
        """The one shape that would break every tool-capable turn, pinned.

        ``tool_kwargs`` is splatted into the call, so a key the merge adds for the
        gate and the route forgot to drop would arrive as an unexpected keyword
        argument. This stub spells ``stream_chat``'s documented parameters out and
        takes **no** ``**kwargs``, so the leak is a ``TypeError`` — and the pump
        turns that into an ``error`` frame, which is what the assertion reads.
        """
        client, root, _seen, _scans = turn
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        set_workspace_hubs(client.app, root, mcp=self.Hub())

        def strict(messages, model, server_url, emit, sampling=None,
                   cancel_event=None, pause_event=None, api_key="none",
                   sysprompt=None, tools=None, tool_executor=None,
                   tool_servers=None, max_tool_iterations=25,
                   uncapped_tool_names=None, retry_budget=None,
                   agent_instructions=None, skills_instructions=None,
                   mode_instructions=None, batch_instructions=None):
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", strict)
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        assert [name for name, _payload in sse_events(response.text)] == ["done"]

    # -- the gate says no --------------------------------------------------------

    def test_an_lsp_only_turn_gets_nothing(self, turn, monkeypatch):
        # LSP tools answer queries and never file bytes, so a catalogue would tell
        # the model to open a file it has no way to open (§5.19).
        client, root, seen, scans = turn
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: [])
        monkeypatch.setattr(routes.turn, "_active_server_ids", lambda: ["pyright"])
        set_workspace_hubs(client.app, root, mcp=NO_HUB, lsp=self.Hub())
        self._post(client)
        assert seen["skills_instructions"] == ""
        assert scans == []
        # The turn really was tool-capable, so this is the gate and not an
        # accident of an empty request.
        assert seen["tool_servers"] == {"use_pyright": "pyright"}

    def test_a_tools_off_agent_gets_nothing(self, turn):
        client, root, seen, scans = turn
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        add_agent(client, "builder", "Builder", systemMessage="PERSONA TEXT",
                  mcpEnable=False, lspEnable=False)
        set_workspace_hubs(client.app, root, mcp=self.Hub())
        # The conversation ticks the connector: it is the mode's gate that empties
        # the tool set, which is what the reserved ``todoBuilder`` looks like.
        self._post(client, agentMode="builder", mcpEnabled=["console"])
        assert seen["skills_instructions"] == ""
        assert scans == []
        # AGENTS.md is unaffected — the opposite rule, and its own case above.
        assert seen["agent_instructions"].endswith("Use pytest.")

    def test_a_connector_that_offers_no_tool_earns_no_catalogue(self, turn):
        # The "survived the three admission gates" clause: declared, enabled,
        # ticked — and never started, so it has no tool to read a file with.
        client, root, seen, scans = turn
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        hub = self.Hub(tools_available=False)
        set_workspace_hubs(client.app, root, mcp=hub)
        self._post(client, mcpEnabled=["console"])
        assert hub.requested_ids == [["console"]]
        assert seen["skills_instructions"] == ""
        assert scans == []

    def test_the_scan_is_never_asked_when_the_gate_is_false(self, turn):
        """§5.19's last constraint, as its own case: the cheap answer comes first."""
        client, root, _seen, scans = turn
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        add_agent(client, "builder", "Builder", systemMessage="PERSONA TEXT",
                  mcpEnable=False, lspEnable=False)
        set_workspace_hubs(client.app, root, mcp=self.Hub())
        self._post(client, agentMode="builder")
        assert scans == []

    def test_a_workspace_with_no_skills_root_gets_an_empty_block(self, turn):
        # No skills anywhere: the §5.13 answer is ``""``, forwarded as-is — not a
        # heading, not a sentence about there being none.
        client, root, seen, scans = turn
        set_workspace_hubs(client.app, root, mcp=self.Hub())
        self._post(client)
        assert seen["skills_instructions"] == ""
        # The gate said yes, so the scan *did* run: an absent root is not a
        # refusal, it is just nothing found.
        assert scans == [1]

    # -- the block is the server's, and it is fresh ------------------------------

    def test_the_block_is_re_read_for_every_turn(self, turn):
        """§5.18: edit a ``SKILL.md`` and the next message sees it."""
        client, root, seen, scans = turn
        set_workspace_hubs(client.app, root, mcp=self.Hub())
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        self._post(client)
        first = seen["skills_instructions"]
        assert "Handles PDF files." in first

        write_skill(root, "pdf-processing", description="Now also fills forms.")
        self._post(client)
        second = seen["skills_instructions"]
        assert "Now also fills forms." in second
        assert "Handles PDF files." not in second
        assert first != second
        assert scans == [1, 1]

    def test_no_request_body_can_add_or_remove_the_block(self, turn):
        """§5.20: the gate is the block's only condition, and it is not a field.

        The body vocabulary is what the guard case checks statically; this is the
        same claim on the wire — a field that *sounds* like the knob §5.20 forbids
        is ignored like any other unknown key, and the server's decision stands
        either way.
        """
        client, root, seen, _scans = turn
        write_skill(root, "pdf-processing", description="Handles PDF files.")
        set_workspace_hubs(client.app, root, mcp=self.Hub())

        for extra in (
            {},
            {"skillsEnabled": True},
            {"skipSkills": True},
            {"withoutSkills": True},
            {"includeSkills": False},
            {"noSkills": True},
            {"suppressSkills": True},
            {"agentsMd": False, "skills": "everything"},
            {"batchContext": "The lot: tasks 1 to 8."},
            {"batchContext": None, "mcpEnabled": ["console"]},
        ):
            self._post(client, **extra)
            assert "pdf-processing" in seen["skills_instructions"], extra

        # And the other way round: nothing a caller sends manufactures a
        # catalogue for a turn that cannot read a file.
        add_agent(client, "builder", "Builder", systemMessage="PERSONA TEXT",
                  mcpEnable=False, lspEnable=False)
        for extra in (
            {"skillsEnabled": True},
            {"includeSkills": True},
            {"batchContext": "The lot: tasks 1 to 8."},
        ):
            self._post(client, agentMode="builder", **extra)
            assert seen["skills_instructions"] == "", extra
