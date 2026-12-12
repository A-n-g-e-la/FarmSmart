# USSD integration

Sandbox infrastructure update: see [Local USSD sandbox](ussd_sandbox.md) for the
separate loopback HTTPS launcher and exclusively single-process limiter adapter.
Normal callback security remains unchanged. The separate, disabled-by-default
ordinary-account development policy requires an explicit launcher flag, environment
opt-ins and the fictional local farmsmart database. The older synthetic-only
exception is not used. Provider callback origin remains unverified; see the
sandbox document before enabling or exposing either policy.

Branch: `feature/ussd-integration`, from backend `99e3922`.
No old branch was merged, and no commit or migration was made.

## Reuse

Recovered the callback blueprint, PIN cryptography/enrollment, two-phase
authentication, keyed fingerprints, transactional repository, replay/expiry
checks, callback ingress, rate limits and timeout safeguards from
`feature/ussd-performance-safety` (`e338cd1`). Reused the farmer PIN form and
protected POST handler from `feature/farmer-ussd-pin-management` (`3832655`),
adapting only dashboard rendering to preserve current HTML/JSON behavior.
The original authentication, storage, PIN, ingress, rate-limit and timeout tests
are retained. The foundation menu tests isolate the old placeholder navigation;
the new advice tests exercise the real callback dispatch to plan services.

Inspected `feature/ussd-plot-selection`. Its later selected_plot_id and
plot_menu_context columns require an additional migration, so that implementation
was not copied wholesale. No new schema or migration is required here. The
existing ten-table MariaDB schema is sufficient, including canonical area_acres.
Historical schema tests inspect the preserved branch's SQL without executing it.

## Journey

1. In the authenticated farmer portal, set/change the existing four-digit USSD
   PIN using the web password. This never changes the web password. PIN changes
   revoke that farmer's previous USSD sessions.
2. Dial: welcome -> request advice -> PIN -> view plots.
3. Choose an owned plot (acres), then its seasonal plan. Lists have three entries
   per page; 9 shows more entries and 0 exits.
4. View the existing fertilizer comparison options, including unavailable ones.
   Choose an option for a short terminal response showing whole-plot fertilizer
   quantity, kg/ha yield, production kg, KES costs/revenue/profit and estimated ROI.
5. Option 6 shows the currently saved web selection, or explains that none exists.

New `ussd_advice_service.py` orchestrates owned plot/plan reads and calls
`compare_saved_plan()`. `ussd_advice_menu.py` only formats bounded ASCII text.
There are no duplicated nutrient, model or ROI calculations. Advice is estimated,
and the response model is never added to XGBoost total yield.

Scenario viewing is read-only. Explicitly confirmed saving reuses the same
preferred-choice persistence as the website, as described below.

## Session handling

Reuses existing session and callback tables, HMAC input fingerprints, PIN
versions, credential/session lock order and fresh authorization checks. Every
input prefix must have been accepted in the real callback ledger. Plot and plan
IDs are hidden from labels but bound to the callback fingerprint; if a list
changes, a choice is refused instead of silently selecting another resource.
No raw PIN history is stored.

Model work runs outside credential/session transactions, followed by another
authorization and expiry check before recording the response. Continuing menu
duplicates are recognized without advancing the session. Terminal advice ends
the session and clears verification metadata; terminal retries are refused rather
than disclosing cached financial advice after authentication has ended.
Menus/results are capped at 160 ASCII characters. No OTP or SMS fallback exists.

## Verification

- 579 Python tests passed, including the recovered safeguards and 14 new advice
  tests for callback flow, actual comparison values, saved choices, pagination,
  changed lists, missing history, PIN revocation, inactive accounts and expiry.
- 141 existing JavaScript tests passed.
- Actual development MariaDB check passed: a uniquely tagged temporary farmer
  enrolled a PIN, selected a 1.123456-acre plot and seasonal plan, viewed all five
  scenarios and retrieved its saved 75% option through seven callback steps.
  The test used synthetic keys and a controlled ingress adapter in memory; it
  does not establish public TLS or Africa's Talking delivery.
- Temporary test records were removed. All original records and table structures
  matched the initial fingerprint afterward. Auto-increment counters advance
  normally; none were reset. No existing user was enrolled or changed.

Initial integration failures were caused by old tests assuming HTML without
Accept headers and placeholder advice; those tests were adapted. One MariaDB
test-harness attempt loaded configuration in the wrong import order and stopped
before creating records; the corrected actual-database run passed.

## Deployment requirements still outstanding

`POST /ussd` is registered, but persistent advice remains disabled by default.
The current local environment has none of the required deployment settings below.
Disabled mode provides only the original non-authenticated shell; it cannot
return a farmer's advice.

Before phone access, configure the existing persistent-flow settings securely:
USSD_SERVICE_CODE, USSD_PIN_PEPPERS and USSD_PIN_CURRENT_KEY_VERSION,
USSD_METADATA_HMAC_KEY, USSD_RELAY_SECRET, USSD_TRUSTED_RELAY_IPS, a stable
SECRET_KEY, and USSD_PERSISTENT_FLOW_ENABLED=true. Retain stable, distinct keys
across restarts. Never commit values or reuse cookie/API keys as PIN/metadata keys.

The existing ingress requires native HTTPS from an approved relay IP with the
X-FarmAdvis-USSD-Relay header, plus a registered deployment-wide
SharedCallbackLimiter in app.extensions['ussd_shared_limiter']. This adapter is
an existing interface, not supplied by this integration. The independent local
limiter does not replace it. Do not enable the flow with a test adapter or bypass
these checks for public deployment. Coordinate the trusted relay/provider
callback setup separately; direct Africa's Talking delivery has not been tested.

No environment files, dependencies, ML artifacts or financial formulas were
changed. Preserve the older branches and stashes for later review.


USSD scenario saving reuses `agricultural_plan_service.select_scenario()`.
Choosing a comparison option opens one decision screen with fertilizer quantity,
kg/acre yield, whole-plot cost, profit and ROI. `1.Save` commits; `0.Back` returns
to the same comparison page without saving. A replacement warning appears only
when a saved choice exists. Long values use compact display notation. The save
and accepted terminal callback share one transaction. Exact plan/preference
changes invalidate confirmation; terminal replays never save again. Preferences
remain visible in the farmer portal, assigned officer view and USSD option 6.

Season labels use readable names and years, with numbered suffixes for repeated
labels. Comparison rates are fertilizer percentages relative to the saved plan;
columns show Rate, Yield (kg/acre) and signed ROI, and paginate if all five rows do not
fit in 160 ASCII characters. Option 6 remains available on either page. An
unavailable option explains a supplied model-range or input-validation reason;
without a recognized reason it directs the farmer to the portal without guessing.
Confirmation hides internal references: exact plan, existing choice and scenario
data remain bound to the accepted callback fingerprint. Sessions started before
this menu/fingerprint update must be redialed; old history is refused safely.

The comparison service derives `predicted_yield_kg_acre` once using the shared
`ACRE_TO_HA` constant. USSD comparisons, details, saved-choice retrieval and
confirmation display this field without converting it again. Internal model
yield and nutrient limits remain kg/ha; whole-plot production stays kg and all
financial results are unchanged. Plot labels spell out acre/acres, retaining
display-only two-decimal rounding. Unavailable rows show N/A; selecting one
shows the supplied farmer-friendly explanation without technical nutrient rates.
