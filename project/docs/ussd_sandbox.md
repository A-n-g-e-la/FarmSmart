# Local USSD sandbox

## Ordinary-account development demonstration

The owner has confirmed that local `farmsmart` contains fictional development
accounts and farm information. The new mode uses ordinary registration and PINs,
without synthetic markers, fixtures or `--allow-unverified-origin`. No new
farmer records are created automatically. The old synthetic-only infrastructure
below is retained as reference and is not enabled by these commands.

Incoming provider origin is UNVERIFIED. The relay's private secret authenticates
only the internal relay hop, not Africa's Talking. Phone/session fields can be
forged; a guessed or compromised PIN can expose fictional account data. PIN
attempt limits, ownership checks, callback rate limits, session expiry and
accepted-prefix/replay checks remain mandatory. This is not production-ready
callback authentication. Do not point it at real farmer records.

The normal application factory and `.env` persistent-flow flag are unchanged.
This policy exists only in the private launcher. It requires the CLI flag plus
explicit environment opt-ins, debug disabled, local `farmsmart`, the confirmed
sandbox service code, no synthetic-only exception, and an exclusive process
lease. Startup performs only `SELECT DATABASE()`, never setup or migrations.
The relay and backend bind only to loopback. Only `POST /ussd` crosses the relay;
the website, officer dashboard, static files and MariaDB are not exposed.

### Exact PowerShell commands (public testing requires separate confirmation)

Stop any existing ngrok command forwarding the same hostname to port 5000.
From a separate PowerShell terminal at the repository root, start the private
authenticated application and HTTPS relay together:

```powershell
Set-Location .\project
$env:FARMADVIS_ENVIRONMENT = "development"
$env:USSD_DEVELOPMENT_CALLBACKS_ENABLED = "true"
$env:USSD_SANDBOX_UNVERIFIED_ORIGIN_ALLOWED = "false"
.venv/Scripts/python.exe -B sandbox_ussd.py --development-callbacks
```

The launcher reads the existing `.env` credentials, PIN keys and relay secrets.
It prints `DEVELOPMENT ONLY: farmsmart`. The public-facing relay endpoint is
`https://127.0.0.1:5444/ussd`; it forwards over verified native HTTPS to the
private callback at `https://127.0.0.1:5443/ussd`. It enables persistent USSD only
inside this debug-disabled single-process launcher and installs the existing
shared limiter adapter. Misconfiguration refuses startup. Do not bypass it.

After local verification and explicit permission to expose the callback, run
in a second terminal at the repository root. Replace `your-tunnel.example` with
your assigned development tunnel hostname in the command and callback URL:

```powershell
Set-Location .\project
ngrok http https://127.0.0.1:5444 --url=https://your-tunnel.example --inspect=false --upstream-tls-verify --upstream-tls-verify-cas=.sandbox/loopback-cert.pem
```

Africa's Talking callback URL, including path:
`https://your-tunnel.example/ussd`

The dashboard URL can remain unchanged; the tunnel upstream must be 5444,
not 5000. Do not change dashboard settings automatically. Disable inspection
and request-body logging because cumulative USSD text contains the PIN. Never
put secrets or PINs into URLs, source, command arguments or screenshots.

### Manual test with an existing registered development farmer

1. Confirm the local website uses `farmsmart`; the farmer must have a USSD PIN,
   an owned plot and an existing seasonal plan. Enter the PIN privately.
2. Open the official Africa's Talking sandbox simulator, use that registered
   phone and dial `*384*090505#`. Choose advice. A four-digit PIN prompt proves
   this is not the disabled legacy callback. If the old account-verification
   message appears, check that the tunnel reaches 5444 and the right launcher.
3. Authenticate, select View plots, an owned plot and a seasonal plan. Check
   all five percentages with existing yield/ROI estimates; use `9.More` if the
   large figures require pagination. Option 6 retrieves a saved preference.
4. Select a visible scenario. Nothing is saved until the confirmation screen's
   `1.Save`. `0.Back` returns to the comparison page without saving. The decision
   screen shows quantity, kg/acre yield, cost, profit and ROI; long figures use
   compact notation. A hidden callback fingerprint binds confirmation to the
   exact plan, current preference and evaluated option.
5. After saving, refresh the farmer plan and assigned officer Saved Fertilizer
   Choices view. They must show the same preference. Redial to retrieve option
   6. Terminal replays are refused and must never save a second time. If an
   acknowledgement fails, check the website before another attempt.
6. Check wrong PINs, unregistered accounts, ownership and expiry without editing
   other records or deliberately exhausting an existing account's PIN limit.
   Plan/area/product/cost/preference changes require fresh confirmation.
7. Stop ngrok and the launcher with Ctrl+C. In the launcher terminal set
   `$env:USSD_DEVELOPMENT_CALLBACKS_ENABLED = "false"`. No `.env` edit is needed.
   Keep demonstration windows short. Restarting the one-process limiter resets
   callback quotas; database PIN attempt limits remain.

### Save transaction and verification boundaries

`prepare_scenario_selection()` evaluates the exact plan outside USSD credential
and session locks. A hidden callback fingerprint binds confirmation to its snapshot;
it is a change detector, not an authentication credential. Each submitted prefix
must already exist in the genuine callback ledger. No model runs while USSD
credential/session locks are held.

Only final confirmation calls the existing `select_scenario()`. An internal
optional cursor joins the USSD transaction and compares the locked current plan
with its prepared snapshot. The preference and terminal callback result commit
together; failure or expiry rolls back both. Web callers retain the existing
three-argument interface and normal transaction ownership.

Focused tests: `test_ussd_plan_advice.py`, `test_ussd_sandbox.py`, and
`test_ussd_selection_persistence.py`. They use mocked session storage, real
loopback TLS and/or isolated SQLite plan SQL. They do not modify `farmsmart` or
the populated one-time MariaDB integration database. They do not prove a live
Africa's Talking journey passed; that requires the supervised simulator test.

## Earlier local and synthetic-only infrastructure (preserved reference)

This launcher is separate from the normal Flask factory. It is a temporary
single-process development arrangement, not a production deployment.
The normal `.env` persistent-flow flag remains false. No schema changes,
migrations, new database or changes to existing farmers are required.

## What runs

`sandbox_ussd.py` owns three loopback ports:

- 5442: exclusive process lease, preventing another sandbox launcher on this host.
- 5443: private FarmAdvis callback, native HTTPS, no web/dashboard routes exposed.
- 5444: native HTTPS relay exposing only `POST /ussd`.

One process serves both HTTPS endpoints using threads, without debug mode or a
reloader. `SandboxSharedLimiter` delegates to the existing atomic sliding-window
and token-bucket implementation. It is deployment-wide only for this exclusively
leased, one-process sandbox, and refuses use after lease closure or a fork.
It is not a multi-worker/distributed limiter; process restart resets its quotas.
PIN attempt limits and USSD session protection remain in the existing services.

The relay verifies a separate `X-FarmAdvis-Sandbox-Entry` secret by default.
It discards caller-supplied trust headers and injects its own backend relay
credential. Upstream TLS certificate verification is enabled, and loopback
forwarding never uses environment HTTP proxies. Scope checks are rate-limited
before database access. Request inspection/body logging must remain disabled.

## Development configuration

Existing `.env` keys/service code are reused. One additional stable random
`USSD_SANDBOX_INGRESS_SECRET` has been added locally without printing its value.
It is separate from `USSD_RELAY_SECRET`, cookie keys and PIN peppers.
No secret belongs in command arguments, callback URLs or Git.

The ignored `.sandbox/` directory holds `loopback-cert.pem` and
`loopback-key.pem`. The certificate is development-only, valid for localhost
and 127.0.0.1. Existing keys are never replaced automatically. Generation uses
the installed XAMPP OpenSSL and its existing configuration file; no Python TLS
package needs installation. Keep the key private and do not install this
development certificate as a general system trust root.

After review, local-only startup from `project/` is:

```powershell
.venv/Scripts/python.exe -B sandbox_ussd.py
```

This explicitly enables persistent authentication only in the private launcher
process. It does not edit `.env` or change the normal application configuration.
Without the separate entry header, callbacks are refused. Stop with Ctrl+C.

Your assigned development tunnel hostname can forward to the relay with verified
TLS. Replace `your-tunnel.example` before running this example from `project/`:

```powershell
ngrok http https://127.0.0.1:5444 --url=https://your-tunnel.example --inspect=false --upstream-tls-verify --upstream-tls-verify-cas=.sandbox/loopback-cert.pem
```

Do not run this before the agreed sandbox test is ready. It does not make
unauthenticated Africa's Talking callbacks acceptable by itself. The dashboard
URL uses `https://your-tunnel.example/ussd` with your assigned hostname; the service code
remains `*384*090505#`. The normal debug-enabled `run.py` is not used here.

## Callback-origin limitation and proposed exception

No documented inbound USSD signature/authentication mechanism has been verified
for this account. Outbound API-key authentication does not establish callback
origin. A successful ngrok request is not proof of Africa's Talking origin.

The proposed temporary demonstration accepts unverified callback origin only
for a dedicated synthetic farmer, while still requiring its actual USSD PIN.
It does not authenticate Africa's Talking and is not production-ready security.
It remains OFF and must not be enabled without explicit approval.

Safeguards implemented for that future mode:

1. Both `--allow-unverified-origin` and the separately enabled
   `USSD_SANDBOX_UNVERIFIED_ORIGIN_ALLOWED=true` are required. The environment
   opt-in remains absent/false; it has not been enabled.
2. A private fixture manifest is mandatory. It has only `farmer_id`, normalized
   `phone_number` and `marker`; it contains no PIN or password.
3. The marker must be `FASandbox-` followed by 32 lowercase hexadecimal digits.
   The existing account must have that exact first name, last name `TestOnly`,
   farmer location `FARMADVIS_SANDBOX_ONLY`, active farmer role and no officer
   assignment. The backend verifies the ID/phone/marker binding at startup and
   again for each callback, behind its request limiter.
4. Only that phone/service code can cross the relay and private backend. Other
   farmers and all normal web endpoints are refused. Existing PIN verification,
   ownership checks, session expiry, replay guards and rate limiting still run.
5. Use only fictional plot/plan data belonging to that synthetic account, and
   a dedicated PIN entered privately. Anyone can spoof the synthetic callback
   phone; attackers could lock this test PIN or disrupt the demonstration.

After separate approval, create a new synthetic account and its plot/plan using
the normal local web workflow, set its dedicated PIN, and save the scope manifest
under ignored `.sandbox/fixture.json`. Never retag or reuse an existing farmer.
Do not enable the exception or create that persistent demo dataset in advance.
Once approved and prepared, the opt-in command also requires
`--fixture .sandbox/fixture.json`. Stop the runtime/tunnel and remove the opt-in
after testing; clean up only the explicitly created synthetic records.

## Verification boundaries

The backend regression run passed 589 Python tests, including the sandbox
infrastructure tests. A controlled public probe also passed seven callbacks
through the existing ngrok hostname and confirmed service code, with verified
TLS to both loopback services. It required the separate entry secret, rejected
requests without that secret, and used only synthetic in-memory records. The
public-origin exception stayed disabled. The probe stopped its tunnel and
servers afterward; it did not use the Africa's Talking simulator.

Local tests exercise actual loopback TLS and certificate validation, relay-secret
handling, real PIN cryptography, plot/plan navigation, five scenarios, saved
choices, expiry/replay behavior, synthetic scope isolation and rate limits.
They reuse synthetic transaction/plan fixtures and explicitly block live MySQL.
No public exception, real farmer records or database writes are used by tests.
Factory opt-in behavior is tested only with local test clients.

The first certificate test exposed XAMPP's stale default OpenSSL configuration
path; generation now supplies the correct existing config explicitly. A failed
PIN dial test now uses a fresh session instead of reusing an ended dial.

Africa's Talking simulator delivery has NOT been tested. It requires explicit
approval for the synthetic-only exception (unless genuine provider-origin
verification becomes available), test data setup and manual simulator dialing.

The reviewed [Africa's Talking authentication article](https://help.africastalking.com/en/articles/5947646-how-can-ensure-that-the-post-request-to-my-callback-url-is-coming-from-africa-s-talking-and-not-some-other-place)
does not specify an inbound USSD signature or shared-secret header. Its API-key
discussion is not evidence that this callback can authenticate provider origin.
The [ngrok HTTPS documentation](https://ngrok.com/docs/gateway/endpoints/http)
describes upstream TLS; transport encryption likewise does not authenticate the
original callback sender.

## Published and local testing suites

The testing results recorded in this document relate to the
development version of FarmSmart. The published repository
retains selected functional tests, while additional integration,
performance and quality assurance tests are maintained locally.

Some historical testing commands and file references may
therefore require the complete local development test suite.
