# Actual harvest feedback

Harvests are farmer-reported actual quantities, separate from predictions and
financial comparisons. One existing seasonal plan has at most one harvest.
Zero kilograms is a reported crop failure; an absent record means not reported.

## Manual schema setup

The migration was applied to the development database on 22 November 2026 at
18:33:08 UTC and verified with eleven tables, an empty harvest table and unchanged
original records. Do not rerun it there. The following instructions apply only
to another separately approved database.
After separate approval, verify the target database and recovery set, pause
writers, and inspect `agricultural_plans` and `farm_plots` key definitions.
Apply `schema/harvest_records.sql` once, after `schema/agricultural_plans.sql`.
It creates only `agricultural_plan_harvests`; it does not alter existing tables.
Verify the primary key, nonnegative quantity check, positive acreage check and
restricting plan foreign key, and confirm the new table is empty.
MariaDB DDL is not atomic: stop and inspect the actual state on any error.
Never blindly rerun the script or reset tables.

Recording requires this migration. Until it is applied, harvest requests return
an unavailable response. Planning History retains its plan cards but disables
harvest entry when harvest data cannot be read. Plan deletion also requires the
new table so its harvest-preservation check cannot be bypassed.

## Storage and corrections

`harvested_quantity_kg` accepts 0 through 999999999.999, at most three decimal
places. Input with excessive precision is rejected, not silently rounded.
`area_acres_at_harvest` stores the farmer-confirmed cultivated acreage for that
season. Initial entry defaults to registered plot acreage; corrections default
to the existing seasonal snapshot. Farmers may explicitly correct both quantity
and acreage. Acreage uses the existing positive plot-area validation, with up to
six decimal places and maximum 999999.999999. It is never silently rounded.
Neither harvest entry nor correction changes registered plot acreage or any
other season. Later plot edits never automatically change the snapshot.
Actual yield is quantity divided by the snapshot, in kg/acre.
No ML, fertilizer, revenue or ROI formulas are involved.

PUT `/farmer/agricultural-plans/<plan_id>/harvest` requires the existing farmer
session and agricultural-plan CSRF token. Supply `harvested_quantity_kg` as
decimal text, `area_acres_at_harvest` as exact decimal text, `expected_updated_at` (null for creation), and `confirm_replace`
(false for creation). Corrections require true and the exact previous version.
An identical current quantity-and-acreage pair is an idempotent read. A stale changed entry
returns 409. Timestamps are UTC; updates advance by at least one microsecond.
Plans with harvests cannot be deleted. There is no harvest-delete workflow.

## Interfaces

- Planning History: record/correct harvest, explicit Save/Cancel, replacement
  confirmation, quantity, actual yield, snapshot acreage and timestamps.
- USSD: `2. Record Harvest`, PIN, `1. View plots`, existing plot and season,
  confirm/correct cultivated acreage, kilograms (zero allowed), explicit Save.
  Decimal tokens are restricted by the state machine to acreage (six places) and
  quantity (three places); PINs and menu selections remain integers. Existing
  callback ingress authentication, rate limits and PIN policy are unchanged.
- Harvest Performance: approved officers select an assigned farmer and plot.
  The chronological table and existing Chart.js line graph show actual yield.
  Missing seasons are null gaps, never fabricated zero yields. No officer writes.

USSD harvest writes and callback acknowledgements share one transaction. Menu
fingerprints bind hidden plot/plan IDs and the correction version. A repeated
successful save acknowledges its original operation without writing again,
including after a newer correction. Authorization and expiry are rechecked.
No callback infrastructure or public exposure is enabled by this feature.

Website acreage uses the shared `acreage-display.js` helper and exactly three
decimal places. Rounding is presentation-only; stored/input acreage, snapshots
and calculation precision remain unchanged. USSD plot labels retain their
existing compact formatting.

## Verification

Use isolated synthetic fixtures for `test_harvest_feedback.py`,
`test_ussd_harvest.py`, frontend harvest/graph tests and browser journeys.
Run the existing farmer, plan, officer, USSD and calculation regressions.
Do not rerun the populated one-time `mariadb_integration.py` suite. Real MariaDB
migration and integration verification require a separately approved isolated
database. SQLite tests do not establish MariaDB DDL compatibility at runtime.

Manual acceptance steps are in `harvest_acceptance.md`. No live farmer records
or Africa's Talking journeys are exercised by the automated fixtures.

## Published and local testing suites

The testing results recorded in this document relate to the
development version of FarmSmart. The published repository
retains selected functional tests, while additional integration,
performance and quality assurance tests are maintained locally.

Some historical testing commands and file references may
therefore require the complete local development test suite.
