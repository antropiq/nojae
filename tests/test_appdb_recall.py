"""The composer's buffer: the two accessors over ``sent_messages``.

The rules this suite is about, each one a behaviour rather than a shape:

* the buffer holds the **newest** ``cap`` entries, oldest out first, and a flush
  enters in the order it went out;
* a text the buffer already holds is not recorded again and the entry it already
  holds is **not moved** — the ``UNIQUE`` constraint is what says so;
* whitespace around a text is not part of it, and a text over the entry limit is
  skipped whole rather than cut;
* a cap of ``0`` is the feature off: nothing recorded and nothing touched;
* one buffer per canonical folder — two folders never see each other, two
  spellings of one folder always do.

Hermeticity is the suite's: ``appdb.PROJECT_ROOT`` is already a temporary
install root for every test (``tests/conftest.py``), so nothing here names a
location.
"""

from pathlib import Path

import pytest

from src.core import appdb


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    """A project folder of this test's own, made on disk."""
    root = tmp_path / "project"
    root.mkdir()
    return root


def workspace_rows() -> list[str]:
    """Every workspace path the store holds, read past the accessors."""
    found = appdb._read("SELECT path FROM workspaces ORDER BY id")
    return [str(row[0]) for row in found]


# -- the buffer, read back ------------------------------------------------------


class TestTheBuffer:
    def test_a_flush_records_each_text_in_order(self, folder: Path):
        assert appdb.recall_record(folder, ["first", "second", "third"], 200) == 3
        assert appdb.recall_entries(folder) == ["first", "second", "third"]

    def test_the_newest_cap_entries_survive_and_the_oldest_go_first(
        self, folder: Path
    ):
        appdb.recall_record(folder, ["a", "b", "c", "d"], 3)

        assert appdb.recall_entries(folder) == ["b", "c", "d"]

    def test_a_cap_arrives_at_call_time(self, folder: Path):
        """The store answers about rows; the caller says what this run allows."""
        appdb.recall_record(folder, ["a", "b", "c"], 3)

        assert appdb.recall_record(folder, ["d"], 2) == 1
        assert appdb.recall_entries(folder) == ["c", "d"]

    def test_a_text_already_in_the_buffer_changes_nothing(self, folder: Path):
        """R7: the entry is not recorded twice and the one there has not moved."""
        appdb.recall_record(folder, ["a", "b", "c"], 200)

        assert appdb.recall_record(folder, ["a"], 200) == 0
        assert appdb.recall_entries(folder) == ["a", "b", "c"]

    def test_a_text_differing_by_one_word_enters_at_the_newest_end(
        self, folder: Path
    ):
        """R8: a recall that was edited is a new entry, not the old one moved."""
        appdb.recall_record(folder, ["run tests", "run lint"], 200)

        assert appdb.recall_record(folder, ["run tests now"], 200) == 1
        assert appdb.recall_entries(folder) == ["run tests", "run lint", "run tests now"]

    def test_whitespace_around_a_text_is_not_part_of_it(self, folder: Path):
        """R9: exact text, whitespace around it ignored."""
        appdb.recall_record(folder, ["  run tests  ", "run tests"], 200)

        assert appdb.recall_entries(folder) == ["run tests"]

        assert appdb.recall_record(folder, ["run the tests"], 200) == 1
        assert appdb.recall_entries(folder) == ["run tests", "run the tests"]

    def test_a_text_with_nothing_in_it_records_nothing(self, folder: Path):
        """R4: a turn with no text leaves no entry."""
        assert appdb.recall_record(folder, ["   ", ""], 200) == 0
        assert appdb.recall_entries(folder) == []


# -- the entry limit ------------------------------------------------------------


class TestTheEntryLimit:
    def test_an_oversized_text_is_skipped_whole_and_the_rest_lands(
        self, folder: Path
    ):
        """B5: skipped, never truncated, and it costs the flush nothing else."""
        oversized = "x" * (appdb.MAX_ENTRY_CHARACTERS + 1)

        assert appdb.recall_record(folder, [oversized, "kept"], 200) == 1
        assert appdb.recall_entries(folder) == ["kept"]

    def test_a_text_at_the_limit_is_recorded(self, folder: Path):
        at_the_limit = "x" * appdb.MAX_ENTRY_CHARACTERS

        assert appdb.recall_record(folder, [at_the_limit], 200) == 1
        assert appdb.recall_entries(folder) == [at_the_limit]


# -- the feature off ------------------------------------------------------------


class TestTheFeatureOff:
    def test_a_cap_of_zero_records_nothing_and_touches_nothing(self, folder: Path):
        """B3: absolute — no row, and no workspace row either."""
        assert appdb.recall_record(folder, ["a", "b"], 0) == 0
        assert appdb.recall_entries(folder) == []
        assert workspace_rows() == []

    def test_a_cap_of_zero_leaves_the_rows_an_earlier_call_wrote_alone(
        self, folder: Path
    ):
        appdb.recall_record(folder, ["a", "b"], 200)

        assert appdb.recall_record(folder, ["c"], 0) == 0
        assert appdb.recall_entries(folder) == ["a", "b"]


# -- the scope ------------------------------------------------------------------


class TestTheScope:
    def test_two_folders_do_not_see_each_others_entries(self, tmp_path: Path):
        first = tmp_path / "first"
        second = tmp_path / "second"
        first.mkdir()
        second.mkdir()
        appdb.recall_record(first, ["said here"], 200)

        assert appdb.recall_entries(second) == []
        assert appdb.recall_entries(first) == ["said here"]

    def test_two_spellings_of_one_folder_reach_one_buffer(self, folder: Path):
        """S1: the canonical folder is the scope, not the spelling."""
        appdb.recall_record(folder, ["said here"], 200)

        assert appdb.recall_entries(f"{folder}/") == ["said here"]
        assert appdb.recall_record(f"{folder}/", ["said there"], 200) == 1
        assert appdb.recall_entries(folder) == ["said here", "said there"]

    @pytest.mark.requires_symlink(
        "one buffer per canonical folder has to hold for a folder reached "
        "through a link as well"
    )
    def test_a_symlink_to_one_folder_reaches_its_buffer(self, tmp_path: Path):
        real = tmp_path / "real"
        real.mkdir()
        link = tmp_path / "link"
        link.symlink_to(real, target_is_directory=True)
        appdb.recall_record(real, ["said here"], 200)

        assert appdb.recall_entries(link) == ["said here"]
        assert appdb.recall_record(link, ["said there"], 200) == 1
        assert appdb.recall_entries(real) == ["said here", "said there"]

    def test_a_folder_never_recorded_into_answers_empty_and_gains_no_row(
        self, folder: Path
    ):
        """A read never materialises a workspace row."""
        assert appdb.recall_entries(folder) == []
        assert workspace_rows() == []

    def test_a_folder_recorded_into_has_its_workspace_row(self, folder: Path):
        appdb.recall_record(folder, ["said here"], 200)

        assert workspace_rows() == [str(folder.resolve())]
