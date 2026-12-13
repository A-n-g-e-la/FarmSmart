"""Single-process local sandbox; no reloader, multiprocessing or public bind."""

import argparse
import json
import os
from pathlib import Path
import threading

from dotenv import load_dotenv


def main():
    root = Path(__file__).resolve().parent
    load_dotenv(root / ".env")
    from app import create_app
    from app.services.ussd_sandbox import (
        SandboxLease, ensure_certificate, prepare_backend, create_relay,
        https_server,
    )
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-unverified-origin", action="store_true",
                        help="Requires separate approval, explicit environment opt-in and synthetic fixture.")
    parser.add_argument("--development-callbacks", action="store_true",
                        help="Explicit local farmsmart demonstration; callback origin is unverified.")
    parser.add_argument("--fixture", type=Path, help="Ignored synthetic scope JSON, never a real farmer.")
    args = parser.parse_args()
    scope = json.loads(args.fixture.read_text()) if args.fixture else None
    app = create_app()
    app.config.update(DEBUG=False, USSD_SANDBOX_INGRESS_SECRET=os.getenv("USSD_SANDBOX_INGRESS_SECRET"),
        FARMADVIS_ENVIRONMENT=os.getenv("FARMADVIS_ENVIRONMENT"),
        USSD_DEVELOPMENT_CALLBACKS_ENABLED=os.getenv("USSD_DEVELOPMENT_CALLBACKS_ENABLED", "false").lower() == "true",
        USSD_SANDBOX_UNVERIFIED_ORIGIN_ALLOWED=os.getenv("USSD_SANDBOX_UNVERIFIED_ORIGIN_ALLOWED", "false").lower() == "true")
    if args.allow_unverified_origin and (scope is None or not app.config["USSD_SANDBOX_UNVERIFIED_ORIGIN_ALLOWED"]):
        parser.error("Unverified-origin mode needs explicit approval/opt-in and a synthetic fixture.")
    if args.development_callbacks and (args.allow_unverified_origin or args.fixture is not None):
        parser.error("Choose development callbacks without the old synthetic-only options.")
    lease = SandboxLease()
    backend = relay_server = None
    worker = None
    try:
        cert, key = ensure_certificate(root / ".sandbox", r"C:\xampp\apache\bin\openssl.exe")
        prepare_backend(app, lease, scope=scope, development_callbacks=args.development_callbacks)

        relay = create_relay(app.config, "https://127.0.0.1:5443/ussd", cert, scope=scope,
                             allow_unverified_origin=args.allow_unverified_origin, development_callbacks=args.development_callbacks)
        backend = https_server(app, 5443, cert, key)
        relay_server = https_server(relay, 5444, cert, key)
        worker = threading.Thread(target=backend.serve_forever, daemon=True)
        worker.start()
        print("Sandbox HTTPS relay: https://127.0.0.1:5444/ussd", flush=True)
        print("One process; persistent authentication is enabled only inside this private launcher.", flush=True)
        if args.development_callbacks:
            print("DEVELOPMENT ONLY: farmsmart; registered farmers still require their USSD PIN.", flush=True)
            print("Callback origin is UNVERIFIED. Only /ussd is exposed; do not use production data.", flush=True)
        print("Unverified callback origin: " + ("DEVELOPMENT CALLBACKS" if args.development_callbacks else "SYNTHETIC-ONLY EXCEPTION" if args.allow_unverified_origin else "DISABLED"), flush=True)
        relay_server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if relay_server:
            relay_server.server_close()
        if backend:
            if worker and worker.is_alive():
                backend.shutdown()
                worker.join(timeout=5)
            backend.server_close()
        lease.close()


if __name__ == "__main__":
    main()
