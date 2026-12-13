"""Local sandbox infrastructure, not imported by the normal application factory.

The only deployment supported here is one loopback serving process. Origin is
not inferred from an outbound API key, ngrok hostname or forwarded headers.
"""

import hmac
import os
from pathlib import Path
import re
import socket
import ssl
import subprocess
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener, HTTPSHandler, ProxyHandler

from flask import Flask, Response, request
from werkzeug.serving import WSGIRequestHandler, make_server

from app.db import get_db_connection
from app.services.registration_service import normalize_kenyan_phone
from app.services.ussd_callback_security import CallbackLimit, SharedCallbackLimiter, load_callback_settings
from app.services.ussd_rate_limiter import LocalUssdLimiter


class SandboxLease:
    """An exclusive fixed loopback port permits one sandbox runtime on this host."""

    def __init__(self):
        self.pid = os.getpid()
        self.socket = socket.socket()
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            self.socket.bind(("127.0.0.1", 5442))
            self.socket.listen(1)
        except Exception:
            self.socket.close()
            raise RuntimeError("Another sandbox runtime is active or its lease port is unavailable.") from None

    @property
    def active(self):
        return self.pid == os.getpid() and self.socket.fileno() >= 0

    def close(self):
        self.socket.close()


class SandboxSharedLimiter(SharedCallbackLimiter):
    """Deployment-wide only for the exclusively leased single-process sandbox.

    Reuses the existing atomic windows/buckets. Never install in another WSGI
    deployment. A fork, closed lease or second launcher cannot reuse this grant.
    """

    deployment_wide = True

    def __init__(self, lease, *, clock=None):
        self.lease = lease
        self.limiter = LocalUssdLimiter(**({"clock": clock} if clock else {}))

    def admit(self, limits):
        if not self.lease.active:
            raise RuntimeError("Sandbox serving lease is unavailable.")
        return self.limiter.admit(limits)


def ensure_certificate(directory, openssl):
    """Generate missing development TLS material; never replace an existing key."""
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    cert, key = directory / "loopback-cert.pem", directory / "loopback-key.pem"
    if cert.exists() != key.exists():
        raise RuntimeError("Incomplete sandbox certificate pair; review it before proceeding.")
    if not cert.exists():
        config = Path(openssl).resolve().parents[1] / "conf" / "openssl.cnf"
        result = subprocess.run([
            str(openssl), "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "365",
            "-keyout", str(key), "-out", str(cert), "-subj", "/CN=FarmAdvis Sandbox Loopback",
            *(["-config", str(config)] if config.is_file() else []),
            "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
        ], capture_output=True, timeout=30)
        if result.returncode:
            raise RuntimeError("Sandbox certificate generation failed; diagnostics suppressed.")
        key.chmod(0o600)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(str(cert), str(key))
    return cert, key


def verify_synthetic_scope(scope):
    """The public exception can reach only a nonce-marked synthetic account."""
    if not isinstance(scope, dict) or set(scope) != {"farmer_id", "phone_number", "marker"}:
        return False
    if (type(scope["farmer_id"]) is not int or scope["farmer_id"] <= 0
            or not isinstance(scope["phone_number"], str)
            or normalize_kenyan_phone(scope["phone_number"]) != scope["phone_number"]
            or not isinstance(scope["marker"], str)
            or not re.fullmatch(r"FASandbox-[0-9a-f]{32}", scope["marker"])):
        return False
    connection = get_db_connection()
    try:
        cursor = connection.cursor()
        cursor.execute(
            "SELECT COUNT(*) FROM users u JOIN farmers f ON f.user_id=u.user_id "
            "WHERE f.farmer_id=%s AND u.phone_number=%s AND u.first_name=%s "
            "AND u.last_name='TestOnly' AND f.location='FARMADVIS_SANDBOX_ONLY' "
            "AND f.assigned_officer_id IS NULL AND u.role='farmer' AND u.status='active'",
            (scope["farmer_id"], scope["phone_number"], scope["marker"]),
        )
        return cursor.fetchone()[0] == 1
    finally:
        connection.close()


def _reply(text="END Sandbox request refused.", status=403):
    return Response(text, status=status, content_type="text/plain; charset=utf-8",
                    headers={"Cache-Control": "no-store"})


def _allowed_payload(scope, service_code):
    if (not request.is_secure or request.remote_addr != "127.0.0.1"
            or request.method != "POST" or request.path != "/ussd"
            or request.mimetype != "application/x-www-form-urlencoded"
            or (request.content_length is not None and not 0 < request.content_length <= 4096)):
        return False
    request.max_content_length = 4096
    request.max_form_memory_size = 4096
    body = request.get_data(cache=True)  # Preserve before parsing and relaying.
    if not body or len(body) > 4096:
        return False
    if (len(request.form.getlist("phoneNumber")) != 1
            or len(request.form.getlist("serviceCode")) != 1
            or request.form["serviceCode"] != service_code):
        return False
    return scope is None or normalize_kenyan_phone(request.form["phoneNumber"]) == scope["phone_number"]


def validate_development_config(config):
    """Only the explicitly acknowledged local academic database/service is allowed.

    This policy is not loaded by create_app() and cannot enable the normal
    callback. It is only available in the exclusively leased local launcher.
    """
    if (config.get("FARMADVIS_ENVIRONMENT") != "development"
            or config.get("USSD_DEVELOPMENT_CALLBACKS_ENABLED") is not True
            or config.get("MYSQL_DATABASE") != "farmsmart"
            or config.get("MYSQL_HOST") not in ("127.0.0.1", "localhost")
            or config.get("USSD_SERVICE_CODE") != "*384*090505#"
            or config.get("DEBUG") is not False
            or config.get("USSD_SANDBOX_UNVERIFIED_ORIGIN_ALLOWED", False) is not False):
        raise ValueError("Development callbacks require explicit local farmsmart sandbox configuration.")


def verify_development_database(app):
    """Read-only startup check; never initialize, migrate, reset or edit records."""
    connection = cursor = None
    try:
        with app.app_context():
            connection = get_db_connection()
            cursor = connection.cursor()
            cursor.execute("SELECT DATABASE()")
            if cursor.fetchone()[0] != "farmsmart":
                raise ValueError("Unexpected development database")
    except Exception:
        raise RuntimeError("Development database verification failed; no runtime started.") from None
    finally:
        if cursor is not None: cursor.close()
        if connection is not None: connection.close()


def prepare_backend(app, lease, *, scope=None, scope_verifier=verify_synthetic_scope, development_callbacks=False):
    """Only this private launcher enables the persistent flow in memory."""
    if not lease.active or app.debug:
        raise RuntimeError("A debug-disabled exclusive sandbox process is required.")
    if development_callbacks:
        if scope is not None:
            raise ValueError("Development callbacks cannot use the synthetic-only scope.")
        validate_development_config(app.config)
        verify_development_database(app)
    app.config.update(USSD_PERSISTENT_FLOW_ENABLED=True, USSD_TRUSTED_RELAY_IPS="127.0.0.1")
    app.extensions["ussd_shared_limiter"] = SandboxSharedLimiter(lease)
    with app.app_context():
        settings = load_callback_settings()
        if scope is not None and not scope_verifier(scope):
            raise RuntimeError("Synthetic fixture could not be verified.")

    @app.before_request
    def sandbox_callback_only():
        if not lease.active:
            return _reply(status=503)
        if development_callbacks:
            try: validate_development_config(app.config)
            except ValueError: return _reply(status=503)
        # Scope verification also queries SQL, so bound it before any DB access.
        try:
            accepted = app.extensions["ussd_shared_limiter"].admit((CallbackLimit(
                "global", b"sandbox/scope-boundary/v1", settings.global_count, 1, settings.global_burst),))
        except Exception:
            return _reply(status=503)
        if not accepted:
            return _reply("END Sandbox rate limit reached.", 429)
        if not _allowed_payload(scope, app.config["USSD_SERVICE_CODE"]):
            return _reply()
        if scope is not None:
            try:
                if not scope_verifier(scope):
                    return _reply()
            except Exception:
                return _reply(status=503)


def create_relay(config, upstream, certificate, *, scope=None, allow_unverified_origin=False, development_callbacks=False):
    """Strip caller trust headers and establish the independent local relay hop.

    Default entry requires a local test secret. The separate public exception
    has no provider-origin authentication and requires two explicit opt-ins.
    """
    if not re.fullmatch(r"https://127\.0\.0\.1:[0-9]+/ussd", upstream):
        raise ValueError("Relay upstream must be the loopback HTTPS callback.")
    entry = config.get("USSD_SANDBOX_INGRESS_SECRET")
    if not isinstance(entry, str) or not entry.isascii() or len(entry) < 32:
        raise ValueError("A separate sandbox entry secret is required.")
    if hmac.compare_digest(entry, config["USSD_RELAY_SECRET"]):
        raise ValueError("Sandbox entry and backend relay secrets must differ.")
    if allow_unverified_origin and (
            config.get("USSD_SANDBOX_UNVERIFIED_ORIGIN_ALLOWED") is not True or scope is None):
        raise ValueError("Unverified public origin requires explicit opt-in and synthetic-only scope.")
    if development_callbacks:
        if allow_unverified_origin or scope is not None:
            raise ValueError("Development and synthetic-only policies cannot be combined.")
        validate_development_config(config)
    context = ssl.create_default_context(cafile=str(certificate))
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=context))
    relay = Flask("farmadvis-sandbox-relay", static_folder=None)
    relay.config.update(DEBUG=False, MAX_CONTENT_LENGTH=4096)

    @relay.post("/ussd")
    def forward():
        if development_callbacks:
            try: validate_development_config(config)
            except ValueError: return _reply(status=503)
        if not _allowed_payload(scope, config["USSD_SERVICE_CODE"]):
            return _reply()
        supplied = request.headers.get("X-FarmAdvis-Sandbox-Entry", "")
        if not (allow_unverified_origin or development_callbacks) and (not supplied.isascii() or not hmac.compare_digest(supplied, entry)):
            return _reply()
        # The private backend re-verifies synthetic ownership behind its limiter.
        # Never forward supplied relay/forwarded/authentication headers.
        outbound = Request(upstream, data=request.get_data(), method="POST", headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "X-FarmAdvis-USSD-Relay": config["USSD_RELAY_SECRET"],
        })
        try:
            with opener.open(outbound, timeout=10) as response:
                body, status = response.read(161), response.status
        except HTTPError as error:
            body, status = error.read(161), error.code
        except (URLError, TimeoutError, OSError):
            return _reply("END Sandbox callback unavailable.", 503)
        if len(body) > 160 or not body.isascii() or not body.startswith((b"CON ", b"END ")):
            return _reply("END Sandbox callback unavailable.", 503)
        return _reply(body.decode("ascii"), status)

    return relay


class QuietHandler(WSGIRequestHandler):
    # No URLs, callback bodies, PIN histories or headers in access logs.
    def log_request(self, *args, **kwargs):
        pass


def https_server(app, port, certificate, key):
    return make_server("127.0.0.1", port, app, threaded=True,
                       ssl_context=(str(certificate), str(key)), request_handler=QuietHandler)
