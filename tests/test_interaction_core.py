"""Tests for the pending-question registry (``core/interaction``)."""

import itertools
import threading

import pytest

from src.core import interaction

#: A slot no two tests share, so a leftover can never be another test's premise.
_names = itertools.count()

#: How long a test waits for a parked worker to start or to end. A guard against
#: a hung thread, never a duration the behaviour depends on.
_GUARD_SECONDS = 5


@pytest.fixture
def slot():
    """One free ``(folder, session)`` pair, released once the test is over."""
    pair = (f"folder-{next(_names)}", f"session-{next(_names)}")
    yield pair
    interaction.release(*pair)


def _park(folder: str, session: str, pause=None, cancel=None):
    """Ask one question and block a worker thread on its wait."""
    pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
    ready = threading.Event()
    ends: list[interaction.WaitEnd] = []

    def run() -> None:
        ready.set()
        ends.append(interaction.wait(pending, pause, cancel))

    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    assert ready.wait(_GUARD_SECONDS), "the parked worker never started"
    return pending, worker, ends


def _join(worker: threading.Thread) -> None:
    worker.join(_GUARD_SECONDS)
    assert not worker.is_alive(), "the parked worker outlived its wait"


class TestTheCaps:
    def test_an_over_long_question_is_refused_naming_the_cap_and_the_amount(self, slot):
        folder, session = slot
        question = "q" * (interaction.QUESTION_CAP + 12)
        with pytest.raises(interaction.QuestionRefusal) as refused:
            interaction.ask(folder, session, question, ["First", "Second"])
        assert str(interaction.QUESTION_CAP) in str(refused.value)
        assert "12" in str(refused.value)

    def test_a_question_at_the_cap_is_accepted(self, slot):
        folder, session = slot
        pending = interaction.ask(
            folder, session, "q" * interaction.QUESTION_CAP, ["First", "Second"]
        )
        assert len(pending.question) == interaction.QUESTION_CAP

    def test_an_over_long_label_is_refused_naming_the_cap_and_the_amount(self, slot):
        folder, session = slot
        label = "l" * (interaction.OPTION_LABEL_CAP + 5)
        with pytest.raises(interaction.QuestionRefusal) as refused:
            interaction.ask(folder, session, "Which one?", ["First", label])
        assert str(interaction.OPTION_LABEL_CAP) in str(refused.value)
        assert "5" in str(refused.value)

    def test_a_label_at_the_cap_is_accepted(self, slot):
        folder, session = slot
        label = "l" * interaction.OPTION_LABEL_CAP
        pending = interaction.ask(folder, session, "Which one?", ["First", label])
        assert pending.options == ("First", label)

    def test_a_blank_question_is_refused(self, slot):
        folder, session = slot
        with pytest.raises(interaction.QuestionRefusal):
            interaction.ask(folder, session, "   ", ["First", "Second"])

    def test_a_blank_option_is_refused(self, slot):
        folder, session = slot
        with pytest.raises(interaction.QuestionRefusal):
            interaction.ask(folder, session, "Which one?", ["First", "  "])

    def test_one_option_is_refused(self, slot):
        folder, session = slot
        with pytest.raises(interaction.QuestionRefusal) as refused:
            interaction.ask(folder, session, "Which one?", ["Only one"])
        assert str(interaction.MIN_OPTIONS) in str(refused.value)

    def test_seven_options_are_refused_naming_the_cap_and_the_amount(self, slot):
        folder, session = slot
        labels = [f"Choice {n}" for n in range(interaction.MAX_OPTIONS + 1)]
        with pytest.raises(interaction.QuestionRefusal) as refused:
            interaction.ask(folder, session, "Which one?", labels)
        assert str(interaction.MAX_OPTIONS) in str(refused.value)
        assert "1" in str(refused.value)

    def test_two_options_are_accepted(self, slot):
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        assert pending.options == ("First", "Second")

    def test_six_options_are_accepted(self, slot):
        folder, session = slot
        pending = interaction.ask(
            folder, session, "Which one?", [f"Choice {n}" for n in range(6)]
        )
        assert len(pending.options) == interaction.MAX_OPTIONS


class TestOneQuestionAtATime:
    def test_a_second_question_on_a_slot_holding_one_is_refused(self, slot):
        folder, session = slot
        interaction.ask(folder, session, "Which one?", ["First", "Second"])
        with pytest.raises(interaction.QuestionRefusal):
            interaction.ask(folder, session, "Another one?", ["Third", "Fourth"])

    def test_a_new_question_is_askable_once_the_first_is_answered(self, slot):
        folder, session = slot
        first = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        interaction.answer(folder, session, first.question_id, "First")
        second = interaction.ask(folder, session, "Another one?", ["Third", "Fourth"])
        assert second.question_id != first.question_id


class TestAnswers:
    def test_an_answered_question_holds_the_label_verbatim(self, slot):
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        label = "  In the database, pinned to the workspace  "
        assert interaction.answer(folder, session, pending.question_id, label) is (
            interaction.Settle.ANSWERED
        )
        assert pending.answer == label

    def test_a_second_answer_cannot_change_the_label(self, slot):
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        interaction.answer(folder, session, pending.question_id, "First")
        assert interaction.answer(folder, session, pending.question_id, "Second") is (
            interaction.Settle.ALREADY_SETTLED
        )
        assert pending.answer == "First"

    def test_a_second_dismiss_cannot_settle_it_again(self, slot):
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        interaction.answer(folder, session, pending.question_id, "First")
        assert interaction.dismiss(folder, session, pending.question_id) is (
            interaction.Settle.ALREADY_SETTLED
        )

    def test_an_answer_on_a_slot_holding_nothing_is_refused_as_such(self, slot):
        folder, session = slot
        assert interaction.answer(folder, session, "no-such-id", "First") is (
            interaction.Settle.NOTHING_PENDING
        )

    def test_an_answer_naming_another_question_is_refused_as_such(self, slot):
        folder, session = slot
        interaction.ask(folder, session, "Which one?", ["First", "Second"])
        assert interaction.answer(folder, session, "no-such-id", "First") is (
            interaction.Settle.WRONG_QUESTION
        )

    def test_a_sibling_slot_is_not_answered_by_it(self, slot):
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        assert interaction.dismiss(
            f"{folder}-other", session, pending.question_id
        ) is interaction.Settle.NOTHING_PENDING

    def test_a_dismissal_on_a_slot_holding_nothing_is_refused_as_such(self, slot):
        folder, session = slot
        assert interaction.dismiss(folder, session, "no-such-id") is (
            interaction.Settle.NOTHING_PENDING
        )


class TestTheWait:
    def test_a_parked_wait_ends_answered(self, slot):
        folder, session = slot
        pending, worker, ends = _park(folder, session)
        interaction.answer(folder, session, pending.question_id, "Second")
        _join(worker)
        assert ends == [interaction.WaitEnd.ANSWERED]
        assert pending.answer == "Second"

    def test_a_parked_wait_ends_dismissed(self, slot):
        folder, session = slot
        pending, worker, ends = _park(folder, session)
        interaction.dismiss(folder, session, pending.question_id)
        _join(worker)
        assert ends == [interaction.WaitEnd.DISMISSED]
        assert pending.answer is None

    def test_a_parked_wait_ends_when_the_reply_is_paused(self, slot):
        folder, session = slot
        pause = threading.Event()
        pending, worker, ends = _park(folder, session, pause=pause)
        pause.set()
        _join(worker)
        assert ends == [interaction.WaitEnd.PAUSED]
        assert not pending.settled.is_set()

    def test_a_parked_wait_ends_when_the_reply_is_cancelled(self, slot):
        folder, session = slot
        cancel = threading.Event()
        pending, worker, ends = _park(folder, session, cancel=cancel)
        cancel.set()
        _join(worker)
        assert ends == [interaction.WaitEnd.CANCELLED]
        assert not pending.settled.is_set()

    def test_a_wait_held_by_the_two_flags_still_ends_on_the_answer(self, slot):
        folder, session = slot
        pause = threading.Event()
        cancel = threading.Event()
        pending, worker, ends = _park(folder, session, pause, cancel)
        interaction.answer(folder, session, pending.question_id, "First")
        _join(worker)
        assert ends == [interaction.WaitEnd.ANSWERED]


class TestTheDeclinedMemory:
    def test_the_memory_appears_on_a_dismissal_and_is_cleared_by_release(self, slot):
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        assert interaction.declined(folder, session) is False
        interaction.dismiss(folder, session, pending.question_id)
        assert interaction.declined(folder, session) is True
        interaction.release(folder, session)
        assert interaction.declined(folder, session) is False

    def test_an_answer_leaves_the_memory_alone(self, slot):
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["First", "Second"])
        interaction.answer(folder, session, pending.question_id, "First")
        assert interaction.declined(folder, session) is False

    def test_releasing_a_slot_holding_nothing_is_quiet(self, slot):
        folder, session = slot
        interaction.release(folder, session)
        interaction.release(folder, session)

    def test_releasing_a_slot_frees_it_for_another_question(self, slot):
        folder, session = slot
        interaction.ask(folder, session, "Which one?", ["First", "Second"])
        interaction.release(folder, session)
        assert interaction.ask(folder, session, "Another?", ["Third", "Fourth"])
