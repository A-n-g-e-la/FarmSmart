# Farmer plot integration

Reuses farm_plot_service.py, its text/location validation and protected plot
routes from feature/plot-location-dropdowns (which builds on farm-plot-management).
The checked-in plot_options.json and loader are recovered unchanged. No frontend,
USSD or officer code is imported. Registration, hashing, farmer profiles and
session authorization are unchanged. This feature uses mysql.connector, not an ORM.

## Area and schema

Store only `farm_plots.area_acres DECIMAL(12,6)`. This restores the existing
acres-based storage and serialization from feature/plot-location-dropdowns,
while retaining the newer owned-detail/deletion endpoints and plan safeguards.
Farmers enter and view acres. Creation and PATCH accept positive `area_acres`
up to 999999.999999 with at most six decimal places. Decimal validation rejects
rounding, exponent strings, non-finite values and booleans. `area_ha` is not an
accepted plot write field. Responses preserve stored acres as decimal text.

Hectares are derived only by the existing calculation services using
`ACRE_TO_HA = 0.40468564224`. Fertilizer, comparison and ROI services retain their
0.0001..10000 hectare calculation limits. A plot outside those limits can be
stored/read, but cannot be used for a plan calculation; metadata edits never
clamp or change its area. No hectare column or second independent area is stored.

Farmer-facing yield rates use kg/acre. The comparison service derives
`predicted_yield_kg_acre = predicted_yield_kg_ha * ACRE_TO_HA` once; website cards,
charts and USSD read that display field without converting it again. Internal
model outputs and nutrient limits remain kg/ha. Whole-plot production remains
`predicted_yield_kg_ha * area_ha`, and financial calculations are unchanged.

The current MariaDB acres column, positive-area constraint, ownership and
administrative location columns already match this representation. No plot
migration is required. `schema/schema.sql` defines the same layout for fresh
databases. Do NOT execute migration 004: its historical hectare-based SQL is
inapplicable and retained only for reference. Do not convert the live database
to hectares. The three missing agricultural-plan tables remain a separate,
manual deployment prerequisite; `schema/agricultural_plans.sql` references only
plot_id and does not depend on a stored area unit. No migration was executed.

## Protected farmer API

- GET `/farmer/plots`, `/farmer/plots/<id>`, `/farmer/plots/options`
- GET `/farmer/plots/csrf-token` for the plot_registration token
- POST `/farmer/plots` (JSON or existing form-data contract)
- PATCH `/farmer/plots/<id>` (JSON, token in X-CSRF-Token)
- DELETE `/farmer/plots/<id>` (token in X-CSRF-Token)

Example creation: `{"plot_name":"North plot","area_acres":"1.000",
"county":"Uasin Gishu","sub_county":"Soy","ward":"Ziwa",
"location":"Near the school","soil_type":"Loam","farming_type":"Rain-fed"}`.
location is the existing optional village/landmark text field, not a replacement
for administrative dropdowns. Existing ward pairs and soil/farming choices are
unchanged. County/sub-county/ward must be submitted together when updating
administrative location. No Trans Nzoia or Kitale dropdown is introduced.

Every route reuses farmer_required and every SQL lookup/update/delete scopes to
the authenticated farmer ID. Client owner IDs never grant access. Mutations reuse
CSRF protection; plot responses use no-store. Legacy plots with missing location
labels remain readable and can receive metadata-only edits.

Area updates lock the owned plot, update its canonical acreage and clear selections
for ALL of that plot's seasonal plans atomically. Other plot selections and the
original plan products remain unchanged. Numerically equal acreage (including
different trailing zeros) or metadata-only edits do not clear choices.
Comparisons subsequently read the new area from farm_plots.
Plot deletion is refused with 409 while plans reference it; farmer/plan deletion
is never cascaded by this feature. Plan creation locks the same plot, preventing
a concurrent deletion from orphaning a plan.

Tests use isolated in-memory SQLite with a connector adapter and mocked failures;
live MySQL connections are blocked. MySQL DECIMAL precision and concurrent locking
still require a disposable MySQL verification environment. The previous 13
registration-web template errors and one static-asset failure were resolved by
frontend integration; they are no longer outstanding dependencies.
After acres reconciliation, 334 Python tests, 141 JavaScript tests and nine
isolated Edge browser journeys passed. No live database was used or changed.

Live deployment still requires the three missing agricultural-plan tables.
Until they are separately approved and created, plan operations, plot deletion
checks and area-change selection invalidation cannot complete against that DB.
