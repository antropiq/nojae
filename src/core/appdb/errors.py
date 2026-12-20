"""The store's one failure type: the refusal that names an unusable store."""

from src.core.messages import Refusal, current_language, render

# -- the failure ---------------------------------------------------------------


class AppStoreError(Exception):
    """The settings store cannot be opened, read or used at this level.

    Carries one :class:`Refusal` — a stable code and its parameters — as its
    only argument, so the sentence is assembled only when it is read (in the
    language the request asked for) and never half-built at the raise site. The
    boot turns it into the app bar's "the settings store is unusable" notice and
    the chat refusal; a route reads the code off :attr:`refusal`.

    Raised rather than collected as a finding because every state it reports
    leaves the store with **no answer to give**: an unreadable file, a file that
    is not a database, a schema this app does not understand. A caller that
    caught nothing would run on an empty store, which is the silent default this
    app refuses everywhere else.
    """

    def __init__(self, *args: object) -> None:
        super().__init__(*args)
        # The canonical payload is the refusal in ``args[0]``. A plain string is
        # still accepted (a test double, or a caller that has no code to carry)
        # and rendered verbatim, so ``str(exc)`` is always a sentence.
        self.refusal: Refusal | None = (
            args[0] if args and isinstance(args[0], Refusal) else None
        )

    def __str__(self) -> str:
        if self.refusal is not None:
            return render(self.refusal.key, self.refusal.params, current_language())
        return super().__str__()
