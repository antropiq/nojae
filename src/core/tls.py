"""The certificate this app serves ``--https`` with: where it lives, how it is
made, and what the app makes of whatever it finds.

Core only: no FastAPI type, no request, no console, nothing that ends the process.
The answers are values and sentences — the boot (``src/api/server.py``) is what
decides what an unusable certificate costs.

**The app never replaces an existing certificate on its own.** A folder holding
something it cannot read, or a pair that has expired, is the operator's to inspect
or delete: overwriting it would destroy the evidence of why it stopped working, and
could overwrite a certificate placed deliberately. So generation writes into an
empty folder only, and refuses in words otherwise.

``openssl`` is a **program**, never a package: it generates the pair and it is what
reads it back, so no DER walking is invented here.
"""

import contextlib
import ipaddress
import os
import shutil
import subprocess
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import Enum
from pathlib import Path
from stat import S_IRUSR, S_IWUSR

from mcp_connectors import gitbash

from . import workspace as workspace_seam

#: The folder at the installation root, and the two files inside it.
CERTS_DIRNAME = ".certs"
CERT_FILENAME = "nojae.crt"
KEY_FILENAME = "nojae.key"

#: How long a generated certificate is valid. Renewal is delete-the-folder and run
#: again, which is why nothing here remembers or schedules a renewal.
VALIDITY_DAYS = 365

#: Within this many days of the end of validity the certificate still serves, but
#: the boot warns: renewal is delete-and-regenerate, so the warning is what tells
#: the operator the folder is due.
EXPIRY_WARNING_DAYS = 30

#: The names a certificate carries beyond the address the run serves: the two
#: loopback names, always, so one certificate stays valid however the app is later
#: booted.
LOOPBACK_NAMES: tuple[str, ...] = ("localhost", "127.0.0.1")

#: How long the program is given before it is treated as not answering.
OPENSSL_TIMEOUT = 60


class CertificateState(Enum):
    """What the certificate folder holds, in the one shape the boot acts on.

    Absent and "holds no pair" are **one** state on purpose: an empty folder is not
    a certificate the app cannot read, it is no certificate yet, and it is the only
    state where creating one is allowed.
    """

    ABSENT = "absent"
    USABLE = "usable"
    EXPIRED = "expired"
    UNREADABLE = "unreadable"


@dataclass(frozen=True, slots=True)
class CertificateReport:
    """The folder's state, the reason in words, and the expiry date when there is one.

    ``reason`` is empty for an absent folder and for a usable one — there is nothing
    wrong with either. The date is ``YYYY-MM-DD`` text and ``days_left`` the days
    still of validity, both ``None`` wherever the certificate did not read far
    enough to name one.
    """

    state: CertificateState
    folder: str
    reason: str = ""
    expires_on: str | None = None
    days_left: int | None = None


# --- where the folder is -----------------------------------------------------


def certs_dir() -> Path:
    """The certificate folder: the installation root's ``.certs``, nothing else.

    Built from :func:`src.core.workspace.installation`, which reads
    ``src.config.PROJECT_ROOT`` at call time, so a test that moves the installation
    moves this folder with it and no path here is ever a literal.
    """
    return Path(workspace_seam.installation()) / CERTS_DIRNAME


def certificate_path() -> Path:
    """The certificate file, presented to browsers."""
    return certs_dir() / CERT_FILENAME


def key_path() -> Path:
    """The private key file. **A secret**, and never a value this module hands out."""
    return certs_dir() / KEY_FILENAME


# --- the names a generated certificate carries -------------------------------


def name_set(host: str) -> tuple[str, ...]:
    """The names a certificate generated for ``host`` carries, the host first.

    The two loopback names are always in, so a certificate generated for a LAN
    address keeps working from the machine itself. A value that **is** one of them
    is not repeated.

    **The port is not here.** A certificate certifies a host; a browser checks the
    port of the URL separately.
    """
    wanted = (host.strip(), *LOOPBACK_NAMES)
    return tuple(dict.fromkeys(name for name in wanted if name))


# --- openssl -----------------------------------------------------------------

#: What the program is called. Patchable, the seam the terminal's own shell
#: selection keeps for "which program runs", so a test forces either answer.
OPENSSL_PROGRAM = "openssl"

#: Which selection runs. Named and patchable rather than read inline, so a test
#: forces the other platform's answer on this runner.
SELECTION_PLATFORM: str = os.name


def openssl_path() -> str | None:
    """The ``openssl`` program to run, or None when no ``openssl`` answers.

    POSIX: ``openssl`` on ``PATH``. Windows: the one inside the Git for Windows
    install the terminal already requires and already discovers —
    :mod:`mcp_connectors.gitbash`, never a second copy of "where is Git".
    """
    if SELECTION_PLATFORM == "posix":
        return shutil.which(OPENSSL_PROGRAM)
    return _windows_openssl()


def _windows_openssl() -> str | None:
    """``openssl`` inside the discovered Git install, or None.

    Asked of the program through ``which`` **under that install's own search path**
    rather than built from a name: which C-runtime tree an install carries is a fact
    about that install, and a wrong guess would only buy a longer refusal.
    """
    root = gitbash.discover_git_install()
    if root is None:
        return None
    environment = gitbash.git_child_env(dict(os.environ), root)
    return shutil.which(OPENSSL_PROGRAM, path=environment.get("PATH"))


def _no_openssl_refusal() -> str:
    """The sentence for "no openssl here", naming where it was looked.

    It also names what will **not** be tried instead, the way the terminal's shell
    refusal does: an app that serves plain http because TLS could not be made is the
    dishonest outcome, and this app never half-works.
    """
    if SELECTION_PLATFORM == "posix":
        return (
            "no openssl was found on PATH, so the self-signed certificate in "
            f"{CERTS_DIRNAME}/ cannot be created. Install openssl, or put it on "
            "PATH and run again: nojae does not serve https without a "
            "certificate, and it will not serve plain http in its place."
        )
    searched = ", ".join(gitbash.GIT_INSTALL_CANDIDATES)
    return (
        f"no openssl was found in Git for Windows, so the self-signed certificate "
        f"in {CERTS_DIRNAME}/ cannot be created: `git` was not on PATH and none "
        f"of the install candidates ({searched}) carries "
        f"{gitbash.TOOLSET_MARKER}. openssl comes from the Git install this app "
        "already requires, so install Git for Windows or point "
        f"{gitbash.GIT_ENV_OVERRIDE} at its install root. nojae does not serve "
        "https without a certificate, and it will not serve plain http in its "
        "place."
    )


# --- generation --------------------------------------------------------------


def create_certificate(host: str) -> tuple[Path | None, str]:
    """``(certificate path, "")`` for a pair just generated, else ``(None, refusal)``.

    The one call in this module that writes, and it writes only into a folder holding
    **no pair at all**: a folder that already holds something — even a pair the app
    cannot read — is the operator's, so the call refuses in words instead. A refusal
    from the program itself leaves nothing behind, because a failed generation may
    not leave a half-written key.
    """
    state = inspect_certificate()
    if state.state is not CertificateState.ABSENT:
        return None, _already_there_refusal(state)

    openssl = openssl_path()
    if openssl is None:
        return None, _no_openssl_refusal()

    directory = certs_dir()
    directory.mkdir(parents=True, exist_ok=True)
    certificate, key = certificate_path(), key_path()
    refused = _run_openssl(
        openssl,
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        str(key),
        "-out",
        str(certificate),
        "-days",
        str(VALIDITY_DAYS),
        "-subj",
        f"/CN={host}",
        *_name_arguments(host),
    )
    if refused:
        _discard(certificate, key)
        return None, refused

    _restrict_key(key)
    return certificate, ""


def _name_arguments(host: str) -> list[str]:
    """The ``-addext`` argument carrying the whole name set, host first.

    One ``-addext``, one extension: several would each carry a name and only the
    last one would survive. An IP goes under ``IP:`` and everything else under
    ``DNS:``, because a browser checks the two kinds separately.
    """
    typed = [
        f"{'IP' if _is_an_address(name) else 'DNS'}:{name}" for name in name_set(host)
    ]
    return ["-addext", "subjectAltName=" + ",".join(typed)]


def _is_an_address(name: str) -> bool:
    try:
        ipaddress.ip_address(name)
    except ValueError:
        return False
    return True


def _already_there_refusal(state: CertificateReport) -> str:
    """The refusal for a folder generation may not write into, naming its state.

    The folder is the operator's in every one of these cases, so each sentence says
    what is in the way and that deleting the folder is what makes a new one.
    """
    folder = state.folder
    if state.state is CertificateState.EXPIRED:
        return (
            f"{folder} already holds a certificate that expired on "
            f"{state.expires_on or 'an unknown date'}: nojae never replaces a "
            "certificate on its own. Delete the folder and run again to create a "
            "new one."
        )
    if state.state is CertificateState.UNREADABLE:
        return (
            f"{folder} already holds a certificate nojae cannot read: it is left "
            f"untouched so it can be inspected. Delete the folder and run again to "
            "create a new one."
        )
    return (
        f"{folder} already holds a usable certificate, so nothing is generated; "
        "delete the folder first to make a new one."
    )


def _run_openssl(program: str, *args: str) -> str:
    """One ``openssl`` call: ``""`` when it answered, else the reason in words.

    Never raises for a refusal — a generation that will not happen is a sentence the
    boot prints, not a traceback.
    """
    try:
        done = subprocess.run(
            [program, *args],
            capture_output=True,
            text=True,
            timeout=OPENSSL_TIMEOUT,
        )
    except OSError as exc:
        return f"{program} could not be run: {exc}"
    except subprocess.TimeoutExpired:
        return f"{program} did not answer within {OPENSSL_TIMEOUT}s"
    if done.returncode != 0:
        return f"{program} refused to generate a certificate: {_words_of(done)}"
    return ""


def _words_of(done: subprocess.CompletedProcess[str]) -> str:
    """The program's own account of a refusal, or its exit status."""
    detail = (done.stderr or done.stdout or "").strip()
    return detail or f"it exited with status {done.returncode}"


def _restrict_key(key: Path) -> None:
    """Owner-only on the private key, where the platform allows it — silently.

    "Where the platform allows it", not "or fail": a filesystem carrying no
    permission bits is no reason to refuse a certificate.
    """
    with contextlib.suppress(OSError):
        os.chmod(key, S_IRUSR | S_IWUSR)


def _discard(*paths: Path) -> None:
    """Remove what a failed generation left, so the folder stays empty.

    Only ever called on files this call has just created, and best-effort: a leftover
    the OS will not let go of becomes the next refusal's to name.
    """
    for path in paths:
        with contextlib.suppress(OSError):
            path.unlink(missing_ok=True)


# --- inspection --------------------------------------------------------------


def expiry_warning(report: CertificateReport) -> str:
    """The expiry warning in words, or ``""`` when the certificate is not due.

    One sentence, said by the boot and read back by whatever asks about the folder
    afterwards: the console carries it at boot, and a run that is still going has no
    way to reach that console later, so it belongs where the folder is read rather
    than where it was written.

    The answer comes from the report's own numbers, so a caller that asked the folder
    some time ago still answers about the certificate it read.
    """
    days = report.days_left
    if (
        report.state is not CertificateState.USABLE
        or days is None
        or days > EXPIRY_WARNING_DAYS
    ):
        return ""
    return (
        f"the certificate in {CERTS_DIRNAME}/ expires on {report.expires_on} "
        f"(in {days} days). Delete the {CERTS_DIRNAME} folder and run again to "
        "create a new one."
    )


def inspect_certificate(folder: Path | None = None) -> CertificateReport:
    """What the folder holds and why — **without writing and without repairing**.

    The four states of :class:`CertificateState`, each with the reason in words and
    the expiry date when the certificate read far enough to name one. A folder the
    app cannot read is reported, never fixed: an expired or corrupt folder is the
    operator's to inspect or delete.

    The certificate is judged **in place**, at the path the folder holds it at, and
    the key beside it; nothing is copied out to be read, because a write is what this
    question promises not to make.

    ``folder`` defaults to :func:`certs_dir`; it is a parameter so a caller can ask
    about a folder other than this installation's own.
    """
    directory = certs_dir() if folder is None else Path(folder)
    certificate, key = directory / CERT_FILENAME, directory / KEY_FILENAME

    for path in (certificate, key):
        if not path.is_file():
            return CertificateReport(CertificateState.ABSENT, str(directory))
        unreadable = _read_failure(path)
        if unreadable is not None:
            return _unreadable(str(directory), unreadable)

    openssl = openssl_path()
    if openssl is None:
        return _unreadable(str(directory), "no openssl is installed to read it with")

    problem = _certificate_problem(openssl, certificate.name, str(certificate))
    if problem is not None:
        return _unreadable(str(directory), problem)
    problem = _key_problem(openssl, key.name, str(key))
    if problem is not None:
        return _unreadable(str(directory), problem)

    expiry = _expiry_of(openssl, str(certificate))
    if expiry is None:
        return _unreadable(str(directory), f"{certificate.name} names no expiry date")
    today = datetime.now(tz=UTC).date()
    until = expiry.date()
    return CertificateReport(
        CertificateState.EXPIRED if until < today else CertificateState.USABLE,
        str(directory),
        "",
        expiry.strftime("%Y-%m-%d"),
        (until - today).days,
    )


def _read_failure(path: Path) -> str | None:
    """Why ``path`` cannot be read, or None when it can.

    The bytes are read and dropped: the question is whether the operator's file is
    there to read, and a folder holding something unreadable is the operator's to
    inspect.
    """
    try:
        path.read_bytes()
    except OSError as exc:
        return f"{path.name} cannot be read ({exc})"
    return None


def _unreadable(folder: str, reason: str) -> CertificateReport:
    return CertificateReport(
        CertificateState.UNREADABLE, folder, f"{reason}; the folder is untouched"
    )


def _certificate_problem(openssl: str, name: str, path: str) -> str | None:
    """Why the certificate at ``path`` is unreadable, or None when it reads."""
    done = _ask(openssl, ["x509", "-in", path, "-noout"])
    if done is None:
        return f"{name} could not be read"
    if done.returncode != 0:
        return f"{name} is not a certificate: {_words_of(done)}"
    return None


def _key_problem(openssl: str, name: str, path: str) -> str | None:
    """Why the key at ``path`` is unreadable, or None when it reads."""
    done = _ask(openssl, ["pkey", "-in", path, "-noout"])
    if done is None:
        return f"{name} could not be read"
    if done.returncode != 0:
        return f"{name} is not a private key: {_words_of(done)}"
    return None


def _expiry_of(openssl: str, path: str) -> datetime | None:
    """The certificate's expiry, or None when it names none.

    A certificate is a date rather than a clock reading, so the answer is taken at
    midnight of the day it is valid until.
    """
    done = _ask(openssl, ["x509", "-in", path, "-noout", "-enddate"])
    if done is None or done.returncode != 0:
        return None
    marked = _words_of(done).partition("=")[2].strip()
    try:
        return datetime.strptime(marked, "%b %d %H:%M:%S %Y %Z").replace(tzinfo=UTC)
    except ValueError:
        return None


def _ask(program: str, args: list[str]) -> subprocess.CompletedProcess[str] | None:
    """One ``openssl`` question, or None when the program would not start."""
    try:
        return subprocess.run(
            [program, *args],
            capture_output=True,
            text=True,
            timeout=OPENSSL_TIMEOUT,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None