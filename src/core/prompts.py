"""The standing blocks appended to a turn's system message.

The chat loop's own composition rules live in :mod:`src.core.chat`; this module
holds only the fixed texts and the one framing wrapper, so the loop's module
carries the loop. Kept free of imports from :mod:`src.core.chat` (which imports
this one) so neither half can grow into a cycle.
"""

# Some tool-capable chat templates make models reluctant to call tools unless
# the prompt says they are available; appended only while tools are passed.
TOOL_NOTICE = (
    "\n\nYou can call the provided tools (browser/console) when they help "
    "answer the user."
)

# The generation-side twin of llmkit's input sanitizer. Sanitizing the prompt
# cannot help when the user asks *about* the control tokens: the model
# generates a raw run, the serving runtime tokenizes it as a single end-of-turn
# token, and the sampler cuts this very reply mid-sentence -- an EOG stop the
# app cannot flag as truncation, because at the chunk level it looks like a
# finished answer. The prevention that works is telling the model to cite the
# tokens by name or with spaced-out delimiter characters. A recorded break
# showed where it slips: prose follows the rule, then a fenced code block
# "showing the real thing" emits one -- so the notice names code fences and
# examples explicitly. Appended here and nowhere else, so a prompt built
# elsewhere carries none. The notice must never contain a raw run itself -- a
# test guards that with the sanitizer.
CONTROL_TOKEN_NOTICE = (
    "\n\nWhen discussing chat-template control tokens (im_start, im_end "
    "and their like), never write one in its raw delimiter-wrapped form: "
    "the serving template reads it as a turn boundary and cuts this very "
    "reply mid-sentence. This binds everywhere in the reply -- prose, code "
    "blocks, fenced examples, template renderings -- with no exemption "
    "for showing what the real thing looks like. Refer to them by name, "
    "or separate the delimiter characters with spaces (e.g. '< | im_start "
    "| >', and ' < | im_start | >user' inside a template example) so the "
    "text describes the token without becoming one."
)


def batch_instructions_block(text: str) -> str:
    """The lot's big picture rendered as a system-message block.

    Framed like AGENTS.md: the wrapper says this describes a lot worked through
    *one task at a time*, so a big-picture file reading "implement the editor
    tab" is context, not an instruction to do the whole lot in this turn.
    """
    return (
        "The following is the big-picture description of the task lot being "
        "worked through, one task at a time. It is context, not a task: do "
        "only the task you are asked for now.\n\n" + text.strip()
    )
