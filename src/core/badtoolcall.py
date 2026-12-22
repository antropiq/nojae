"""Repairing a tool call a model wrote as *text* instead of as a ``tool_calls`` delta.

The recogniser is :class:`src.core.tooltext.TextToolCallFilter`; this module is
what the chat loop does once the filter has held a call back. The round is
repaired rather than ended: the call is reported to the UI as a bad call, the
model is fed a tool turn explaining the mistake (with the names it actually had
when it invented one), and the reply carries on in the same turn.
"""

from typing import Any

# The one id a text-shaped call round is reported under: the round produced no
# structured call, so no id came off the wire for it.
BAD_TOOL_CALL_ID = "bad-tool-call"

# What a reply whose tool call arrived as text is told back. The loop repairs
# the round instead of ending it, so the model gets the correction and the
# reply carries on in the same turn.
BAD_TOOL_CALL_MESSAGE = (
    "Your last tool call did not succeed: it arrived as text instead of as a "
    "tool call, so nothing was executed. Call one of the tools that were "
    "actually offered, submitting it as a real tool call rather than writing "
    "the call out in your answer."
)


def _tool_names(tools: list[dict[str, Any]] | None) -> set[str]:
    """The tool names a round offered the model, in the wire's own shape."""
    names: set[str] = set()
    for tool in tools or []:
        function = tool.get("function") if isinstance(tool, dict) else None
        name = function.get("name") if isinstance(function, dict) else None
        if isinstance(name, str) and name:
            names.add(name)
    return names


def _bad_tool_call_content(name: str, offered: set[str]) -> str:
    """What one text-shaped call's tool turn answers with.

    A name the round *did* offer needs only to be resubmitted; one the model
    invented is told the names it actually had.
    """
    if name in offered:
        return (
            f"Error: the call to '{name}' arrived as text, so it was not "
            "executed. Retry it as a real tool call."
        )
    return (
        f"{BAD_TOOL_CALL_MESSAGE}\n\n"
        f"Tool '{name}' is not one of them. Available: "
        f"{', '.join(sorted(offered)) or 'none'}."
    )
