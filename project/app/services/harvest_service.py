"""Owned harvest recording; quantities and acreage remain exact decimal values."""

import re
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from app.models import harvest_record as model
from app.services.agricultural_plan_service import PlanNotFound, _positive_id, _transaction


class HarvestConflict(Exception):
    """The harvest changed since the farmer opened the entry or confirmation."""


def quantity(value):
    if isinstance(value, bool) or not isinstance(value, (str, int, float, Decimal)):
        raise ValueError("Enter a nonnegative quantity in kg with up to three decimal places")
    text = str(value)
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]{1,3})?", text) or len(text) > 32:
        raise ValueError("Enter a nonnegative quantity in kg with up to three decimal places")
    result = Decimal(text)
    if result > Decimal("999999999.999"):
        raise ValueError("Harvest quantity is too large")
    return result


def acreage(value):
    # Use the registered-plot validator without rounding its six-place values.
    from app.services.farm_plot_service import _validate_plot_fields
    values, errors = _validate_plot_fields({"area_acres": value}, partial=True)
    if errors:
        raise ValueError(errors["area_acres"])
    return values["area_acres"]


def serialize(row):
    if row is None:
        return None
    result = dict(row)
    amount, area = Decimal(str(row["harvested_quantity_kg"])), Decimal(str(row["area_acres_at_harvest"]))
    if not area.is_finite() or area <= 0:
        raise ValueError("Harvest acreage must be positive")
    result.update(harvested_quantity_kg=str(amount), area_acres_at_harvest=str(area),
                  actual_yield_kg_acre=float(amount / area))
    for key in ("created_at", "updated_at"):
        value = result[key]
        result[key] = value.isoformat() if hasattr(value, "isoformat") else str(value)
    return result


def _read(cursor, farmer_id, plan_id):
    _positive_id(farmer_id, "farmer_id")
    _positive_id(plan_id, "plan_id")
    plan = model.owned_plan(cursor, farmer_id, plan_id)
    if plan is None:
        raise PlanNotFound("Plan not found")
    return plan, serialize(model.get_record(cursor, plan_id))


def get_harvest(farmer_id, plan_id):
    with _transaction() as cursor:
        return _read(cursor, farmer_id, plan_id)[1]


def list_harvests(farmer_id, plot_id):
    from app.services.agricultural_plan_service import _owned_plot
    with _transaction() as cursor:
        _owned_plot(cursor, farmer_id, plot_id)
        cursor.execute("SELECT h.* FROM agricultural_plan_harvests h JOIN agricultural_plans a "
                       "ON a.plan_id=h.plan_id WHERE a.plot_id=%s", (plot_id,))
        return [serialize(row) for row in cursor.fetchall()]


def prepare_harvest(farmer_id, plan_id):
    with _transaction() as cursor:
        plan, harvest = _read(cursor, farmer_id, plan_id)
        return {"harvest": harvest, "area_acres": str(plan["area_acres"])}


def save_harvest(farmer_id, plan_id, data, *, cursor=None, expected_area=None):
    if not isinstance(data, dict) or set(data) != {"harvested_quantity_kg", "area_acres_at_harvest", "expected_updated_at", "confirm_replace"}:
        raise ValueError("Supply quantity, seasonal acreage, expected_updated_at and confirm_replace")
    amount = quantity(data["harvested_quantity_kg"])
    area = acreage(data["area_acres_at_harvest"])
    if type(data["confirm_replace"]) is not bool:
        raise ValueError("confirm_replace must be a boolean")
    expected = data["expected_updated_at"]
    if expected is not None and not isinstance(expected, str):
        raise ValueError("Invalid harvest version")
    with (_transaction() if cursor is None else nullcontext(cursor)) as active:
        plan, existing = _read(active, farmer_id, plan_id)
        acreage(plan["area_acres"])
        if expected_area is not None and Decimal(expected_area) != Decimal(str(plan["area_acres"])):
            raise HarvestConflict("Plot acreage changed; record the harvest again")
        if existing:
            # A retry of the current value is a read, never another correction.
            if (Decimal(existing["harvested_quantity_kg"]) == amount
                    and Decimal(existing["area_acres_at_harvest"]) == area):
                return existing
            if not data["confirm_replace"] or expected != existing["updated_at"]:
                raise HarvestConflict("Harvest changed. Reload it and confirm the correction")
            old_time = datetime.fromisoformat(existing["updated_at"])
            stamp = max(datetime.now(timezone.utc).replace(tzinfo=None), old_time + timedelta(microseconds=1))
            active.execute("UPDATE agricultural_plan_harvests SET harvested_quantity_kg=%s, area_acres_at_harvest=%s, updated_at=%s "
                           "WHERE plan_id=%s", (str(amount), str(area), stamp, plan_id))
        else:
            if expected is not None or data["confirm_replace"]:
                raise HarvestConflict("Harvest changed. Reload it before saving")
            stamp = datetime.now(timezone.utc).replace(tzinfo=None)
            active.execute("INSERT INTO agricultural_plan_harvests "
                           "(plan_id, harvested_quantity_kg, area_acres_at_harvest, created_at, updated_at) "
                           "VALUES (%s,%s,%s,%s,%s)", (plan_id, str(amount), str(area), stamp, stamp))
        return serialize(model.get_record(active, plan_id))
