"""The certificate folder: where it is, what a generation is asked for, and what
whatever is found in it answers.

Every case runs on a **moved** installation root (``make_the_install`` on a
``tmp_path``), so nothing here reads, writes or stats this checkout's own
``.certs/`` — a case that generated a pair without moving the install would leave one
in the working tree.

The generation is driven by a **faked** ``openssl`` — the argv it builds is recorded,
never executed, which is where the name set, the validity span and the two file
names are asserted. The inspection is driven by **planted** files: a real pair
generated once per run by this machine's own ``openssl``, and a corrupt one planted
as text. That pair is the only thing here that proves the planted folders are the
shape a real generation leaves behind, so the cases that need it skip with a
sentence naming it when this machine has no ``openssl``.

An **expired** pair cannot be planted as one — the program refuses an end date
before today, in every spelling tried — so the expired case plants the real pair and
moves the day instead.

The private key is never asserted on: its name, its presence and its permissions are
the facts, never its bytes.
"""

import os
import stat
import subprocess
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest

from src.core import tls
from tests.conftest import make_the_install

CORRUPT_TEXT = b"planted, not a certificate, and never a key either"


@pytest.fixture(autouse=True)
def install(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    """This scratch folder **is** the installation, so ``.certs`` lands in it."""
    return make_the_install(monkeypatch, tmp_path)


@pytest.fixture
def faked(monkeypatch: pytest.MonkeyPatch) -> list[list[str]]:
    """A generation that always succeeds, keeping every argv it was given."""
    calls: list[list[str]] = []
    monkeypatch.setattr(
        tls,
        "_run_openssl",
        lambda program, *args: calls.append([program, *args]) or "",
    )
    return calls


@pytest.fixture
def hidden(monkeypatch: pytest.MonkeyPatch) -> None:
    """No ``openssl`` on this machine: the discovery seam hidden the way the
    terminal's own tests hide it."""
    monkeypatch.setattr(tls.shutil, "which", lambda *a, **k: None)
    monkeypatch.setattr(tls.gitbash, "discover_git_install", lambda *a, **k: None)


def today_is(monkeypatch: pytest.MonkeyPatch, day: date) -> None:
    """Freeze the one question the expiry answer asks — "what day is it"."""

    class Frozen(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.combine(day, datetime.min.time(), tzinfo=tz)

    monkeypatch.setattr(tls, "datetime", Frozen)


class TestWhereTheFolderIs:
    """One folder at the installation root, and the two names inside it."""

    def test_the_folder_moves_with_the_installation(self, install: Path):
        assert tls.certs_dir() == install / tls.CERTS_DIRNAME

    def test_the_two_names_are_the_pair_a_server_is_handed(self, install: Path):
        assert tls.certificate_path().name == "nojae.crt"
        assert tls.key_path().name == "nojae.key"
        assert tls.certificate_path().parent == tls.certs_dir()
        assert tls.key_path().parent == tls.certs_dir()

    def test_nothing_is_there_until_something_writes_it(self, install: Path):
        assert not tls.certs_dir().exists()


class TestTheNamesACertificateCarries:
    """The address the run serves, and the two loopback names. No port."""

    def test_the_host_comes_first_and_the_loopback_names_follow(self):
        assert tls.name_set("192.168.1.9") == ("192.168.1.9", "localhost", "127.0.0.1")

    def test_a_host_that_is_already_a_loopback_name_is_not_repeated(self):
        assert tls.name_set("localhost") == ("localhost", "127.0.0.1")

    def test_no_name_carries_a_port(self):
        assert all(":" not in name for name in tls.name_set("192.168.1.9"))


class TestWhatTheGenerationIsAskedFor:
    """The argv, the validity span and the permissions the key ends up with."""

    def test_the_validity_span_is_the_module_own_number(self, install, faked):
        tls.create_certificate("192.168.1.9")
        argv = faked[0]
        assert argv[argv.index("-days") + 1] == str(tls.VALIDITY_DAYS)

    def test_the_whole_name_set_is_carried(self, install, faked):
        tls.create_certificate("192.168.1.9")
        argv = faked[0]
        extension = argv[argv.index("-addext") + 1]
        assert extension.startswith("subjectAltName=")
        for name in tls.name_set("192.168.1.9"):
            assert name in extension

    def test_the_pair_is_written_under_the_two_names_it_answers_for(
        self, install, faked
    ):
        certificate, refusal = tls.create_certificate("192.168.1.9")
        argv = faked[0]
        assert refusal == ""
        assert certificate == tls.certificate_path()
        assert argv[argv.index("-keyout") + 1] == str(tls.key_path())
        assert argv[argv.index("-out") + 1] == str(tls.certificate_path())

    def test_the_subject_names_the_host_this_run_was_given(self, install, faked):
        tls.create_certificate("192.168.1.9")
        assert "192.168.1.9" in faked[0][faked[0].index("-subj") + 1]

    def test_the_folder_is_made_for_the_pair(self, install, faked):
        tls.create_certificate("192.168.1.9")
        assert tls.certs_dir().is_dir()

    def test_the_private_key_is_owner_only_where_permissions_mean_anything(
        self, install, faked
    ):
        """Owner-only, on the platform that carries permission bits."""
        if os.name != "posix":
            pytest.skip("this platform carries no permission bits to set")
        key = tls.key_path()
        key.parent.mkdir(parents=True)
        key.write_bytes(b"planted")
        tls._restrict_key(key)
        assert stat.S_IMODE(key.stat().st_mode) == stat.S_IRUSR | stat.S_IWUSR

    def test_a_key_the_platform_will_not_chmod_does_not_stop_the_pair(
        self, install, faked, monkeypatch
    ):
        """Owner-only is "where the platform allows it", never "or fail"."""
        monkeypatch.setattr(tls.os, "chmod", _refuse)
        assert tls.create_certificate("192.168.1.9")[1] == ""


class TestNothingIsReplaced:
    """The app never writes over a certificate that is already there."""

    def test_a_pair_it_cannot_read_is_not_offered_for_replacement(self, install, faked):
        """The assertion that matters most here: the files are byte-for-byte what
        they were, and no generation was asked for."""
        directory = tls.certs_dir()
        directory.mkdir()
        (directory / tls.CERT_FILENAME).write_bytes(CORRUPT_TEXT)
        (directory / tls.KEY_FILENAME).write_bytes(CORRUPT_TEXT)
        before = {path.name: path.read_bytes() for path in directory.iterdir()}

        certificate, refusal = tls.create_certificate("192.168.1.9")

        assert certificate is None
        assert "cannot read" in refusal
        assert tls.certs_dir().is_dir()
        assert faked == []
        assert {path.name: path.read_bytes() for path in directory.iterdir()} == before

    def test_a_usable_pair_is_left_alone(self, install, faked, usable_pair):
        certificate, refusal = tls.create_certificate("192.168.1.9")
        assert certificate is None
        assert "usable" in refusal
        assert faked == []
        assert tls.certificate_path().read_bytes() == usable_pair[0]

    def test_an_expired_pair_is_left_alone(
        self, install, faked, usable_pair, monkeypatch
    ):
        today_is(monkeypatch, usable_pair[2] + timedelta(days=1))
        certificate, refusal = tls.create_certificate("192.168.1.9")
        assert certificate is None
        assert "expired" in refusal
        assert usable_pair[2].isoformat() in refusal
        assert faked == []
        assert tls.certificate_path().read_bytes() == usable_pair[0]

    def test_a_program_that_refuses_leaves_no_half_written_key(
        self, install, monkeypatch
    ):
        monkeypatch.setattr(tls, "openssl_path", lambda: "openssl")
        monkeypatch.setattr(tls, "_run_openssl", lambda *_a: "openssl said no")
        certificate, refusal = tls.create_certificate("192.168.1.9")
        assert certificate is None
        assert "openssl said no" in refusal
        assert not tls.certificate_path().exists()
        assert not tls.key_path().exists()


class TestWhenNoOpensslAnswers:
    """The refusal names where it looked, and leaves nothing behind."""

    def test_the_refusal_names_where_it_looked(self, install, hidden):
        certificate, refusal = tls.create_certificate("192.168.1.9")
        assert certificate is None
        assert "PATH" in refusal
        assert tls.CERTS_DIRNAME in refusal

    def test_no_folder_is_left_behind(self, install, hidden):
        tls.create_certificate("192.168.1.9")
        assert not tls.certs_dir().exists()

    def test_the_windows_sentence_names_the_git_installs_it_searched(
        self, install, monkeypatch
    ):
        monkeypatch.setattr(tls, "SELECTION_PLATFORM", "nt")
        refusal = tls._no_openssl_refusal()
        for candidate in tls.gitbash.GIT_INSTALL_CANDIDATES:
            assert candidate in refusal


class TestWhatTheFolderAnswers:
    """The four states, each with the reason in words."""

    def test_an_absent_folder_answers_absent(self, install):
        report = tls.inspect_certificate()
        assert report.state is tls.CertificateState.ABSENT
        assert report.folder == str(tls.certs_dir())

    def test_a_folder_holding_no_pair_answers_the_same_state(self, install):
        tls.certs_dir().mkdir()
        assert tls.inspect_certificate().state is tls.CertificateState.ABSENT

    def test_a_folder_holding_only_half_a_pair_answers_absent(self, install, usable_pair):
        tls.certificate_path().unlink()
        assert tls.inspect_certificate().state is tls.CertificateState.ABSENT

    def test_a_usable_pair_answers_usable_with_its_expiry_date(
        self, install, usable_pair, monkeypatch
    ):
        today_is(monkeypatch, usable_pair[2] - timedelta(days=10))
        report = tls.inspect_certificate()
        assert report.state is tls.CertificateState.USABLE
        assert report.expires_on == usable_pair[2].isoformat()

    def test_an_expired_pair_answers_expired_naming_the_date(
        self, install, usable_pair, monkeypatch
    ):
        today_is(monkeypatch, usable_pair[2] + timedelta(days=1))
        report = tls.inspect_certificate()
        assert report.state is tls.CertificateState.EXPIRED
        assert report.expires_on == usable_pair[2].isoformat()

    def test_a_corrupt_pair_answers_unreadable_with_a_reason(self, install, usable_pair):
        tls.certificate_path().write_bytes(CORRUPT_TEXT)
        report = tls.inspect_certificate()
        assert report.state is tls.CertificateState.UNREADABLE
        assert tls.CERT_FILENAME in report.reason
        assert report.reason

    def test_a_key_that_is_not_a_key_answers_unreadable(self, install, usable_pair):
        tls.key_path().write_bytes(CORRUPT_TEXT)
        report = tls.inspect_certificate()
        assert report.state is tls.CertificateState.UNREADABLE
        assert tls.KEY_FILENAME in report.reason

    def test_a_file_it_cannot_read_answers_unreadable(self, install, usable_pair, monkeypatch):
        monkeypatch.setattr(Path, "read_bytes", _refuse)
        report = tls.inspect_certificate()
        assert report.state is tls.CertificateState.UNREADABLE
        assert "cannot be read" in report.reason

    def test_inspection_writes_and_repairs_nothing(self, install, usable_pair):
        """The folder is exactly what it was, down to the bytes, after the question."""
        before = _the_folder()
        tls.inspect_certificate()
        assert _the_folder() == before

    def test_the_question_is_asked_of_the_folder_it_is_given(self, install, tmp_path):
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        assert tls.inspect_certificate(elsewhere).folder == str(elsewhere)


class TestAgainstARealOpenssl:
    """What a real generator leaves behind, and what a real pair is worth."""

    @pytest.fixture(autouse=True)
    def needs_openssl(self):
        if tls.openssl_path() is None:
            pytest.skip(
                "this machine has no openssl to find, so no real pair can be "
                "generated: the planted folders above are the coverage instead"
            )

    def test_a_generated_pair_reads_as_usable_and_names_the_host(self, install):
        certificate, refusal = tls.create_certificate("192.168.1.9")
        assert refusal == "", refusal
        assert tls.inspect_certificate().state is tls.CertificateState.USABLE

        names = _asked(["x509", "-in", str(certificate), "-noout", "-text"]).stdout
        for name in tls.name_set("192.168.1.9"):
            assert name in names, f"{name} is not in the certificate"

    def test_a_generated_pair_carries_the_module_own_validity_span(self, install):
        certificate, refusal = tls.create_certificate("192.168.1.9")
        assert refusal == "", refusal
        until = _expiry_of(certificate)
        assert until == date.today() + timedelta(days=tls.VALIDITY_DAYS)


# --- the helpers, and the pairs they plant -------------------------------------


def _refuse(*_args, **_kwargs):
    raise OSError("the platform refused")


def _asked(args: list[str]) -> subprocess.CompletedProcess[str]:
    """One ``openssl`` question, run for real.

    The program comes from the module's own discovery, so this asks the same
    ``openssl`` the app would rather than one this machine happens to have on PATH.
    """
    return subprocess.run(
        [tls.openssl_path(), *args], capture_output=True, text=True
    )


def _asked_for_bytes(args: list[str]) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run([tls.openssl_path(), *args], capture_output=True)


def _the_folder() -> dict[str, tuple[bytes, int]]:
    """The certificate folder as it is: every file's bytes and mtime."""
    return {
        path.name: (path.read_bytes(), path.stat().st_mtime_ns)
        for path in tls.certs_dir().iterdir()
    }


def _pair_in(directory: Path) -> tuple[Path, Path] | None:
    """A real pair in ``directory``, or None when the program refuses one.

    ``-days`` is ``tls.VALIDITY_DAYS``: the folder planted here is the shape a
    generation this module would run leaves behind, validity included.
    """
    directory.mkdir(parents=True, exist_ok=True)
    certificate, key = directory / tls.CERT_FILENAME, directory / tls.KEY_FILENAME
    done = _asked_for_bytes(
        [
            "req", "-x509", "-new", "-newkey", "rsa:2048", "-nodes",
            "-keyout", str(key), "-out", str(certificate), "-days",
            str(tls.VALIDITY_DAYS), "-subj", "/CN=nojae",
        ]
    )
    if done.returncode != 0:
        return None
    return certificate, key


def _expiry_of(certificate: Path) -> date:
    """The day the program itself answers this certificate expires on."""
    asked = _asked(["x509", "-in", str(certificate), "-noout", "-enddate"]).stdout
    marked = asked.partition("=")[2].strip()
    return datetime.strptime(marked, "%b %d %H:%M:%S %Y %Z").replace(tzinfo=UTC).date()


@pytest.fixture(scope="session")
def a_real_pair(tmp_path_factory: pytest.TempPathFactory) -> tuple[bytes, bytes, date] | None:
    """One real pair for the whole run, or None when this machine refuses one.

    Asked for once because an RSA key is the one thing here that is not instant.
    """
    made = _pair_in(tmp_path_factory.mktemp("tls-pair"))
    if made is None:
        return None
    certificate, key = made
    return certificate.read_bytes(), key.read_bytes(), _expiry_of(certificate)


@pytest.fixture
def usable_pair(install: Path, a_real_pair) -> tuple[bytes, bytes, date]:
    """The installation's folder holding a usable pair, as
    ``(certificate, key, the day it expires on)``.

    The pair is the one the program generated and the date is the one it answered for
    it, so a case that needs an expired folder moves the day rather than planting a
    date no certificate can carry.
    """
    if a_real_pair is None:
        pytest.skip(
            "this machine's openssl refused to generate a pair, so no usable "
            "folder can be planted: the argv cases above cover the generation"
        )
    _plant(a_real_pair[0], a_real_pair[1])
    return a_real_pair


def _plant(certificate: bytes, key: bytes) -> None:
    directory = tls.certs_dir()
    directory.mkdir(parents=True, exist_ok=True)
    (directory / tls.CERT_FILENAME).write_bytes(certificate)
    (directory / tls.KEY_FILENAME).write_bytes(key)