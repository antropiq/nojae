"""The streaming loop itself: frames, order, tools and the figures.

Every case here drives :func:`src.core.chat.stream_chat` with the LLM client
stubbed, so what is asserted is what the loop emits — never a model's answer.
"""

import threading
from copy import deepcopy
from typing import Any

from src.core import chat as chat_core
from tests.conftest import scripted_clock
from tests.llmkit_fakes import (
    FakeStream,
    content_chunk,
    finish_chunk,
    reasoning_chunk,
    tool_call_chunk,
    usage_chunk,
)


class TestStreamChatTruncation:
    """A server-cut reply must end on ``error``, not a tidy ``done``.

    Without this, a stream that ends with no finish_reason chunk (llama.cpp
    losing its upstream mid-generation) is indistinguishable from a finished
    answer: the UI would settle to idle with a half-finished task, and a
    half-streamed tool call would be executed with truncated arguments.
    """

    def _run(self, monkeypatch, generator, **kwargs):
        monkeypatch.setattr("src.core.chat.stream_completion", lambda **kw: generator)
        events = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi?"}],
            "model-a",
            "http://server:8080/v1",
            events.append,
            **kwargs,
        )
        return events

    def test_cut_reply_ends_on_error_not_done(self, monkeypatch):
        events = self._run(
            monkeypatch,
            FakeStream([content_chunk("half an "), content_chunk("answer")]),
        )
        assert [e["event"] for e in events][-1] == "error"
        assert events[-1]["message"] == chat_core.TRUNCATION_MESSAGE
        assert "done" not in [e["event"] for e in events]

    def test_completed_reply_still_ends_on_done(self, monkeypatch):
        events = self._run(
            monkeypatch,
            FakeStream([content_chunk("hi"), finish_chunk("stop")]),
        )
        assert events[-1]["event"] == "done"

    def test_plain_iterable_is_left_alone(self, monkeypatch):
        # Fails open: a stream shape that records nothing reads as finished.
        events = self._run(monkeypatch, iter([content_chunk("hi")]))
        assert events[-1]["event"] == "done"

    def test_cut_tool_call_is_not_executed(self, monkeypatch):
        # The dangerous case: a tool call whose arguments stopped streaming
        # would run with truncated JSON, and the model would be told its own
        # arguments were invalid — blaming it for a transport cut.
        executed = []
        chunk = {
            "choices": [
                {
                    "delta": {
                        "tool_calls": [
                            {
                                "index": 0,
                                "id": "call-1",
                                "function": {
                                    "name": "execute_command",
                                    "arguments": '{"command": "ls -l',
                                },
                            }
                        ]
                    }
                }
            ]
        }
        events = self._run(
            monkeypatch,
            FakeStream([chunk]),
            tools=[{"type": "function", "function": {"name": "execute_command"}}],
            tool_executor=lambda name, args: executed.append(name) or "ok",
        )
        assert executed == []
        assert not [e for e in events if e["event"] == "tool_call"]
        assert events[-1]["event"] == "error"

    def test_reasoning_only_cut_ends_on_error(self, monkeypatch):
        events = self._run(
            monkeypatch, FakeStream([reasoning_chunk("thinking…")])
        )
        assert events[-1]["event"] == "error"

    def test_empty_stream_is_not_flagged(self, monkeypatch):
        events = self._run(monkeypatch, FakeStream([]))
        assert events[-1]["event"] == "done"


class TestStreamChat:
    def _run(self, monkeypatch, chunks, cancel_event=None):
        monkeypatch.setattr(
            "src.core.chat.stream_completion", lambda **kwargs: iter(chunks)
        )
        events = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi?"}],
            "model-a",
            "http://server:8080/v1",
            events.append,
            cancel_event=cancel_event,
        )
        return events

    def test_non_object_tool_arguments_are_not_executed(self, monkeypatch):
        for arguments in ("[]", '"text"', "42"):
            streams = [
                FakeStream(
                    [
                        tool_call_chunk(
                            call_id="call-1", name="read_file", arguments=arguments
                        ),
                        finish_chunk("stop"),
                    ]
                ),
                FakeStream([content_chunk("corrected"), finish_chunk("stop")]),
            ]
            monkeypatch.setattr(
                "src.core.chat.stream_completion",
                lambda streams=streams, **kwargs: streams.pop(0),
            )
            events = []
            executed = []
            chat_core.stream_chat(
                [{"role": "user", "content": "read"}],
                "m",
                "http://s/v1",
                events.append,
                tools=[{"type": "function", "function": {"name": "read_file"}}],
                tool_executor=lambda name, args, executed=executed: executed.append(
                    (name, args)
                )
                or "ok",
            )

            assert executed == []
            result = next(event for event in events if event["event"] == "tool_result")
            assert result["ok"] is False

    def test_emits_reasoning_once_then_tokens_then_done(self, monkeypatch):
        events = self._run(
            monkeypatch,
            [
                reasoning_chunk("thinking"),
                reasoning_chunk(" more"),
                content_chunk("Hel"),
                content_chunk("lo"),
                usage_chunk(prompt=5, completion=7, total=12),
            ],
        )
        names = [e["event"] for e in events]
        # The one-shot `reasoning` flag opens the phase, then every thinking
        # delta streams as its own `reasoning_delta` frame.
        assert names == [
            "reasoning",
            "reasoning_delta", "reasoning_delta",
            "token", "token",
            "done",
        ]
        assert [e["text"] for e in events if e["event"] == "reasoning_delta"] == [
            "thinking", " more",
        ]
        text = "".join(e["text"] for e in events if e["event"] == "token")
        assert text == "Hello"
        # Reasoning is never ANSWER text: it stays out of `token` frames and
        # out of the assistant turn fed back to the model.
        assert all("thinking" not in e["text"] for e in events if e["event"] == "token")
        assert events[0] == {"event": "reasoning"}  # flag carries no text
        done = events[-1]
        assert done["tokens"] == 7
        assert done["tokensEstimated"] is False
        # Single round: the occupancy figure is that round's total, exact.
        assert done["contextTokens"] == 12
        assert done["contextEstimated"] is False

    def test_context_estimated_from_prompt_when_server_reports_no_usage(
        self, monkeypatch,
    ):
        # No usage chunk at all: completion keeps its char estimate, and the
        # occupancy figure adds the char estimate of the prompt the request
        # carries (system prompt + user text) — flagged as estimated.
        from src.core.models import DEFAULT_LLM_SYSPROMPT
        from src.core.utils import estimate_completion_tokens

        events = self._run(monkeypatch, [content_chunk("Hello there")])
        done = events[-1]
        prompt_est = estimate_completion_tokens(
            DEFAULT_LLM_SYSPROMPT + chat_core.CONTROL_TOKEN_NOTICE + "hi?"
        )
        assert done["tokens"] == estimate_completion_tokens("Hello there")
        # Without usage the occupancy figure is the char-based round
        # estimate (prompt + estimated generation), flagged.
        assert done["contextTokens"] == prompt_est + done["tokens"]
        assert done["contextEstimated"] is True

    def test_context_prompt_exact_when_only_completion_is_estimated(
        self, monkeypatch,
    ):
        # prompt without completion or total: the exact prompt is kept, only
        # the generation share is char-estimated (flagged).
        events = self._run(
            monkeypatch,
            [content_chunk("abcd"), usage_chunk(prompt=40)],
        )
        done = events[-1]
        assert done["tokens"] == 1  # 4 chars / 4
        assert done["tokensEstimated"] is True
        assert done["contextTokens"] == 41
        assert done["contextEstimated"] is True

    def test_reasoning_deltas_open_and_extend_decode_window(self, monkeypatch):
        # t0, reasoning, reasoning, content — the usage-only chunk is not
        # timed. The window must start at the first reasoning delta, so tok/s
        # does not pretend thinking was free.
        # t0 + one arrival per generated chunk. The clock answers for
        # ``src.core.chat`` alone: a process-wide patch of the stdlib's
        # ``time.monotonic`` lets anything else (a dropped ``IocpProactor``
        # finalised by the GC, on Windows) drain the script before the turn
        # reads it. See ``tests.conftest.scripted_clock``.
        clock = scripted_clock(monkeypatch, [0.0, 1.0, 2.0, 6.0])
        events = self._run(
            monkeypatch,
            [
                reasoning_chunk("thinking"),
                reasoning_chunk(" more"),
                content_chunk("Hi"),
                usage_chunk(prompt=5, completion=9, total=14),
            ],
        )
        done = events[-1]
        assert clock == []
        assert done["ttft"] == 1.0  # first generated delta was reasoning
        assert done["took"] == 6.0
        assert done["tokens"] == 9  # completion usage counts reasoning tokens
        # Single round: the decode window equals took - ttft, thinking included.
        assert done["decode"] == 5.0

    def test_prepends_system_prompt(self, monkeypatch):
        from src.core.models import DEFAULT_LLM_SYSPROMPT

        captured = {}

        def fake_completion(**kwargs):
            captured.update(kwargs)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s/v1", lambda e: None
        )
        assert captured["messages"][0] == {
            "role": "system",
            # The standing app-owned notice rides every chat turn.
            "content": DEFAULT_LLM_SYSPROMPT + chat_core.CONTROL_TOKEN_NOTICE,
        }

    def test_configured_sysprompt_is_prepended(self, monkeypatch):
        captured = {}

        def fake_completion(**kwargs):
            captured.update(kwargs)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s/v1", lambda e: None,
            sysprompt="Answer concisely.",
        )
        assert captured["messages"][0] == {
            "role": "system",
            "content": "Answer concisely." + chat_core.CONTROL_TOKEN_NOTICE,
        }

    def test_existing_system_prompt_kept(self, monkeypatch):
        captured = {}

        def fake_completion(**kwargs):
            captured.update(kwargs)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        chat_core.stream_chat(
            [{"role": "system", "content": "be nice"}, {"role": "user", "content": "hi"}],
            "m",
            "http://s/v1",
            lambda e: None,
        )
        # Kept as the base of the system message; the standing notice
        # still rides, appended after it.
        assert captured["messages"][0]["content"] == (
            "be nice" + chat_core.CONTROL_TOKEN_NOTICE
        )

    def test_existing_history_is_not_mutated_between_calls(self, monkeypatch):
        messages = [
            {"role": "system", "content": "be nice"},
            {"role": "user", "content": "hi"},
        ]
        original = deepcopy(messages)
        captured = []

        def fake_completion(**kwargs):
            captured.append(kwargs["messages"])
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        for _ in range(2):
            chat_core.stream_chat(
                messages,
                "m",
                "http://s/v1",
                lambda event: None,
                agent_instructions="project rules",
            )

        assert messages == original
        assert captured[0] == captured[1]
        assert captured[0][0]["content"].count(chat_core.CONTROL_TOKEN_NOTICE) == 1

    def test_agent_instructions_appended_to_the_system_message(self, monkeypatch):
        captured = {}

        def fake_completion(**kwargs):
            captured.update(kwargs)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s/v1", lambda e: None,
            sysprompt="Answer concisely.",
            agent_instructions="project root is /srv/proj\n\nuse pytest",
        )
        system = captured["messages"][0]
        assert system["role"] == "system"
        assert system["content"].startswith("Answer concisely.")
        assert system["content"].endswith("project root is /srv/proj\n\nuse pytest")

    def test_blank_agent_instructions_leave_the_prompt_untouched(self, monkeypatch):
        captured = {}

        def fake_completion(**kwargs):
            captured.update(kwargs)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s/v1", lambda e: None,
            sysprompt="Answer concisely.", agent_instructions="",
        )
        assert captured["messages"][0]["content"] == (
            "Answer concisely." + chat_core.CONTROL_TOKEN_NOTICE
        )

    def test_agent_instructions_do_not_suppress_the_tool_notice(self, monkeypatch):
        # Instruction files mention "tool" everywhere; the notice-skipping
        # heuristic must judge only the configured prompt, so passing the
        # instructions separately keeps the nudge alive.
        captured = {}

        def fake_completion(**kwargs):
            captured.update(kwargs)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s/v1", lambda e: None,
            sysprompt="Answer concisely.",
            tools=[{"type": "function", "function": {"name": "use_thing"}}],
            tool_executor=lambda name, args: "ok",
            agent_instructions="tools are documented in AGENTS.md",
        )
        system = captured["messages"][0]["content"]
        assert chat_core.TOOL_NOTICE.strip() in system
        assert system.endswith("tools are documented in AGENTS.md")

    # -- mode_instructions: the mode's own generated blocks (am-04) ----------

    def _captured_system(self, monkeypatch, **kwargs) -> str:
        captured = {}

        def fake_completion(**kw):
            captured.update(kw)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s/v1",
            lambda e: None, **kwargs,
        )
        return captured["messages"][0]["content"]

    def test_mode_instructions_are_appended_after_the_project_instructions(
        self, monkeypatch
    ):
        content = self._captured_system(
            monkeypatch,
            sysprompt="Answer concisely.",
            agent_instructions="project root is /srv/proj",
            mode_instructions="the lot conventions",
        )
        assert content == (
            "Answer concisely."
            + chat_core.CONTROL_TOKEN_NOTICE
            + "\n\nproject root is /srv/proj\n\nthe lot conventions"
        )

    def test_mode_instructions_are_no_op_when_absent_or_blank(self, monkeypatch):
        # The regression guard: for anyone who never touches the feature the
        # system message is byte-identical to the one chat produced before.
        plain = self._captured_system(
            monkeypatch, sysprompt="Answer concisely.",
            agent_instructions="Project root /x",
        )
        for blank in (None, ""):
            assert self._captured_system(
                monkeypatch, sysprompt="Answer concisely.",
                agent_instructions="Project root /x", mode_instructions=blank,
            ) == plain
        assert "conventions" not in plain

    def test_mode_instructions_do_not_suppress_the_tool_notice(self, monkeypatch):
        # Mirror of the agent_instructions case above: the blocks are appended
        # *after* the notice heuristic has run, so text about tools in them
        # cannot switch the notice off.
        content = self._captured_system(
            monkeypatch,
            sysprompt="Answer concisely.",
            tools=[{"type": "function", "function": {"name": "use_thing"}}],
            tool_executor=lambda name, args: "ok",
            mode_instructions="the tools here write files in todos/",
        )
        assert chat_core.TOOL_NOTICE.strip() in content
        assert content.endswith("the tools here write files in todos/")

    def test_a_persona_that_already_offers_tools_gets_no_notice(self, monkeypatch):
        # The persona arrives as ``sysprompt``, so the existing word check
        # judges it: a mode whose own text already speaks of tools needs no
        # nudge, and ``mode_instructions`` below cannot talk it out of one.
        content = self._captured_system(
            monkeypatch,
            sysprompt="Use the tools to prove the change.",
            tools=[{"type": "function", "function": {"name": "use_thing"}}],
            tool_executor=lambda name, args: "ok",
        )
        assert content.count(chat_core.TOOL_NOTICE.strip()) == 0
        assert content.startswith("Use the tools")

    def test_six_part_order_is_persona_notice_agents_skills_mode_lot(self, monkeypatch):
        # Extended by skl-04: §5.16 puts the skills catalogue between AGENTS.md
        # and the mode's blocks, so this is the order the signature spells too
        # (pinned by the case below).
        content = self._captured_system(
            monkeypatch,
            sysprompt="PERSONA.",
            tools=[{"type": "function", "function": {"name": "use_thing"}}],
            tool_executor=lambda name, args: "ok",
            agent_instructions="AGENTS_MD_BLOCK",
            skills_instructions="SKILLS_CATALOGUE",
            mode_instructions="MODE_BLOCKS",
            batch_instructions="LOT_BIG_PICTURE",
        )
        order = [
            content.index("PERSONA."),
            content.index(chat_core.TOOL_NOTICE.strip()),
            content.index("AGENTS_MD_BLOCK"),
            content.index("SKILLS_CATALOGUE"),
            content.index("MODE_BLOCKS"),
            content.index("LOT_BIG_PICTURE"),
        ]
        assert order == sorted(order)
        assert len(set(order)) == 6

    def test_a_blank_skills_block_leaves_the_system_content_untouched(
        self, monkeypatch
    ):
        # The regression guard for the new rail position: for anyone whose turn
        # has no catalogue, the system message is byte-identical to the one chat
        # produced before this block existed.
        plain = self._captured_system(
            monkeypatch,
            sysprompt="Answer concisely.",
            agent_instructions="Project root /x",
            mode_instructions="MODE BLOCKS",
        )
        for blank in (None, ""):
            assert self._captured_system(
                monkeypatch,
                sysprompt="Answer concisely.",
                agent_instructions="Project root /x",
                skills_instructions=blank,
                mode_instructions="MODE BLOCKS",
            ) == plain
        assert "Skills" not in plain

    def test_the_block_adds_no_event_to_the_stream(self, monkeypatch):
        # The catalogue is text decided before the worker starts: it adds no
        # frame and no terminal path. One real stream with the block present
        # still closes on exactly one ``done``.
        monkeypatch.setattr(
            "src.core.chat.stream_completion",
            lambda **kw: FakeStream([content_chunk("hi"), finish_chunk("stop")]),
        )
        events: list[dict[str, Any]] = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s/v1", events.append,
            skills_instructions="SKILLS_CATALOGUE",
        )
        assert [e["event"] for e in events][-1] == "done"
        assert len([e for e in events
                    if e["event"] in ("done", "error", "pause_ack")]) == 1

    def test_a_catalogue_full_of_the_word_tool_does_not_silence_the_notice(
        self, monkeypatch
    ):
        # §5.17's reason for the separate argument, asserted on the block itself:
        # the catalogue is a list of things to open *with a tool*, and it is
        # appended after the word check, so it cannot talk the notice out of
        # existing.
        content = self._captured_system(
            monkeypatch,
            sysprompt="Answer concisely.",
            tools=[{"type": "function", "function": {"name": "use_thing"}}],
            tool_executor=lambda name, args: "ok",
            skills_instructions="SKILLS: read these tools with your tools",
        )
        assert chat_core.TOOL_NOTICE.strip() in content
        assert content.endswith("SKILLS: read these tools with your tools")

    def test_stream_chat_never_learns_what_a_mode_is(self):
        """The seam: this module takes text, so its callers stay mode-blind."""
        import inspect

        source = inspect.getsource(chat_core)
        assert "agent_modes" not in source
        assert "mode_instructions" in source
        names = list(inspect.signature(chat_core.stream_chat).parameters)
        assert "mode" not in names
        assert names.index("agent_instructions") < names.index("skills_instructions")
        assert names.index("skills_instructions") < names.index("mode_instructions")
        assert names.index("mode_instructions") < names.index("batch_instructions")

    def test_call_failure_emits_error(self, monkeypatch):
        def boom(**kwargs):
            raise RuntimeError("down")

        monkeypatch.setattr("src.core.chat.stream_completion", boom)
        events = []
        chat_core.stream_chat([{"role": "user", "content": "hi"}], "m", "http://s", events.append)
        assert [e["event"] for e in events] == ["error"]
        assert "down" in events[0]["message"]

    def test_cancel_stops_without_done(self, monkeypatch):
        cancel = threading.Event()
        cancel.set()
        stream = FakeStream([content_chunk("x")])
        monkeypatch.setattr(
            "src.core.chat.stream_completion", lambda **kwargs: stream
        )
        events = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s", events.append,
            cancel_event=cancel,
        )
        assert events == []
        # The stream owns its own teardown now, so this is the assertion that
        # the cancel path reaches it: one ``close()`` on the stream itself.
        assert stream.close_calls == 1

    def test_cancel_close_errors_are_swallowed(self, monkeypatch):
        cancel = threading.Event()
        cancel.set()
        # The double is deliberately stricter than ``ChatStream.close()`` (which
        # never raises): only a close that really fails exercises the
        # best-effort wrapper on the cancel path.
        monkeypatch.setattr(
            "src.core.chat.stream_completion",
            lambda **kwargs: FakeStream(
                [content_chunk("x")],
                close_error=RuntimeError("socket already gone"),
            ),
        )
        events = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}], "m", "http://s", events.append,
            cancel_event=cancel,
        )
        assert events == []

    def test_estimates_tokens_without_usage(self, monkeypatch):
        events = self._run(monkeypatch, [content_chunk("hello world!!!")])
        done = events[-1]
        assert done["event"] == "done"
        assert done["tokens"] == 4
        assert done["tokensEstimated"] is True

    def test_char_estimate_covers_reasoning_text(self, monkeypatch):
        # No usage at all: the ~4 chars/token fallback must count the
        # reasoning deltas too (they were generated tokens), not just answer
        # text: 8 reasoning chars + "hi" = 10 chars -> 3 tokens.
        events = self._run(
            monkeypatch,
            [reasoning_chunk("thinking"), content_chunk("hi")],
        )
        done = events[-1]
        assert done["tokens"] == 3
        assert done["tokensEstimated"] is True

    def test_total_minus_prompt_derived_across_rounds_without_completion(
        self, monkeypatch,
    ):
        # A server that omits completion_tokens but reports total/prompt per
        # request: without tools the single usage chunk still yields total -
        # prompt, not flagged as estimated.
        events = self._run(
            monkeypatch,
            [content_chunk("hi"), usage_chunk(prompt=5, total=12)],
        )
        done = events[-1]
        assert done["tokens"] == 7
        assert done["tokensEstimated"] is False

    def test_multimodal_content_passed_through_untouched(self, monkeypatch):
        captured = {}

        def fake_completion(**kwargs):
            captured.update(kwargs)
            return iter([])

        monkeypatch.setattr("src.core.chat.stream_completion", fake_completion)
        parts = [
            {"type": "text", "text": "describe"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAA="}},
        ]
        chat_core.stream_chat(
            [{"role": "user", "content": parts}], "m", "http://s/v1", lambda e: None
        )
        # Only the system message is prepended; the multimodal parts are
        # handed to the seam's ``messages`` as-is (the body they land in is
        # asserted once in ``tests/test_llmkit_client.py``).
        assert captured["messages"][1] == {"role": "user", "content": parts}
