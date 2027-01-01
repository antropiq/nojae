"""The certificate lifecycle of one boot: whether this run may serve ``--https``.

Asked **before anything is served**, and the answer is either the pair to serve
with or the boot's ending. There is no mode where the app serves plain HTTP
because the certificate was missing or was declined.

The certificate module answers *what the folder holds*; this module decides what
each state costs, and is the one place that asks the operator — so nothing under
``core`` reads a console.
"""

import logging
import ssl
import sys
from typing import Any

from src.core import tls as certificate

_log = logging.getLogger("nojae")


def serve_options(host: str) -> dict[str, Any]:
    """What ``run`` hands uvicorn so the server is a TLS server.

    ``Any`` and not ``object`` because the result is splatted into
    ``uvicorn.run``: a value typed ``object`` fails the check of every parameter
    the splat has to satisfy, which is a diagnostic per keyword it does not
    name rather than a statement about this dict.

    An unusable certificate ends the boot here rather than returning a value: the
    folder is settled **before** the server starts, so the cost is a sentence and
    no serve, not a bind that fails after the app has announced itself.
    """
    report = certificate.inspect_certificate()
    if report.state is certificate.CertificateState.USABLE:
        _warn_when_expiry_is_near(report)
    elif report.state is certificate.CertificateState.EXPIRED:
        _refuse(
            f"the certificate in {certificate.CERTS_DIRNAME}/ expired on "
            f"{report.expires_on}: delete the {certificate.CERTS_DIRNAME} folder "
            "and run again to create a new one."
        )
    elif report.state is certificate.CertificateState.UNREADABLE:
        _refuse(
            f"the certificate in {certificate.CERTS_DIRNAME}/ is unusable: "
            f"{report.reason}"
        )
    else:
        _offer(host)
        report = certificate.inspect_certificate()
        if report.state is not certificate.CertificateState.USABLE:
            _refuse(
                report.reason or f"{report.folder} holds no certificate pair"
            )

    return {
        "ssl_certfile": str(certificate.certificate_path()),
        "ssl_keyfile": str(certificate.key_path()),
        # uvicorn loads the pair through the factory, which ends the boot in
        # words when it cannot — so a folder that reads as a certificate but
        # cannot be loaded still never serves, rather than failing at the bind
        # after the boot has said it is serving.
        "ssl_context_factory": _pair_or_refuse,
    }


def _warn_when_expiry_is_near(report: certificate.CertificateReport) -> None:
    """The warning inside the last days of validity — a warning, not a refusal."""
    warning = certificate.expiry_warning(report)
    if warning:
        _log.warning("%s", warning)


def _refuse(reason: str) -> None:
    """Say why the boot ends, and end it. Nothing is served after this."""
    _log.error("%s", reason)
    raise SystemExit(1)


def _offer(host: str) -> None:
    """Make a certificate for ``host``, or end the boot.

    Asking is for a **terminal**: with none attached there is nobody to answer, so
    the question is not asked and the boot ends with what to run instead. Answering
    anything but a yes is a no, and a no never falls back to plain HTTP.
    """
    folder = f"{certificate.CERTS_DIRNAME}/"
    pair = f"{folder}{certificate.CERT_FILENAME} and {folder}{certificate.KEY_FILENAME}"
    if not sys.stdin.isatty():
        print(
            "Not starting: no certificate in .certs/ and this session cannot ask. "
            f"Run `nojae --host {host} --https` in a terminal to create one.",
            flush=True,
        )
        raise SystemExit(1)
    offer = f"No usable certificate in {folder}Create a self-signed one for {host} now?"
    if input(f"{offer} [y/N] ").strip().lower() not in {"y", "yes"}:
        print(
            "Not starting: there is no certificate to serve https on. Answer yes "
            f"next time, or create {pair} yourself.",
            flush=True,
        )
        raise SystemExit(1)
    made, refusal = certificate.create_certificate(host)
    if made is None:
        _refuse(refusal)


def _pair_or_refuse(_config, default_factory) -> ssl.SSLContext:
    """The server's TLS context, from the two files the folder holds.

    Uvicorn calls it as ``(config, default_factory)``, so the **second** argument
    is the factory that builds the context; a pair it cannot load ends the boot
    in words instead of failing at the bind, after the boot has said it is
    serving.
    """
    context = default_factory()
    try:
        context.load_cert_chain(
            str(certificate.certificate_path()), str(certificate.key_path())
        )
    except (OSError, ssl.SSLError) as exc:
        raise SystemExit(
            f"the certificate in {certificate.CERTS_DIRNAME}/ could not be loaded "
            f"({exc}): delete the folder and run again to create a new one."
        ) from None
    return context