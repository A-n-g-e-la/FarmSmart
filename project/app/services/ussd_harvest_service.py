"""PIN-authenticated harvest menus using the existing callback ledger."""

import hmac
import json
import re
from decimal import Decimal

from app.models.ussd_fingerprints import fingerprint_input, valid_callback_text
from app.models.ussd_repository import SAFE_RESPONSES, ussd_transaction
from app.services import harvest_service as harvests
from app.services import ussd_authentication_service as auth
from app.services.agricultural_plan_service import list_plans
from app.services.farm_plot_service import get_farmer_plots
from app.services.ussd_advice_menu import message, page, plan_labels, plot_label


def render(farmer_id, choices, accept):
    """Rebuild genuine menus; accept binds each response to hidden record IDs."""
    result = get_farmer_plots(farmer_id)
    if not result["ok"]:
        raise ValueError("Plots unavailable")
    items = result["plots"]
    context = {"plots": [(p["plot_id"], p["area_acres"]) for p in items]}
    stage, offset, plan_id = "plots", 0, None
    labels, title = [plot_label(p) for p in items], "Select plot"
    response = page(title, labels)
    if not choices or choices[0] not in ("0", "1"):
        raise ValueError("Invalid menu selection")
    if choices[0] == "0":
        return message("Goodbye.", end=True), {}, None
    for index, choice in enumerate(choices[1:], 3):
        accept(index, response, context)
        if not response.startswith("CON"):
            raise ValueError("Session ended")
        if stage == "quantity":
            amount = harvests.quantity(choice)
            prepared = context["season"]
            existing = prepared["harvest"]
            data = {"harvested_quantity_kg": str(amount),
                    "area_acres_at_harvest": context["cultivated_area"],
                    "expected_updated_at": existing["updated_at"] if existing else None,
                    "confirm_replace": existing is not None}
            context["entry"] = {"plan_id": plan_id, "data": data, "area": prepared["area_acres"]}
            actual_yield = amount / Decimal(context["cultivated_area"])
            previous = "Replaces harvest.\n" if existing else ""
            response = message(
                f"Harvest: {amount} kg\nArea: {context['cultivated_area']} acres\n"
                f"Yield: {actual_yield:.3f} kg/acre\n{previous}\n1. Confirm harvest yield\n0. Cancel")
            stage = "confirm"
            continue
        if choice == "0":
            return message("Cancelled.", end=True), context, None
        if stage == "area":
            if choice == "2":
                response = message("Enter cultivated acres.\nUp to 6 decimal places.\n0.Cancel")
                stage = "area_value"
                continue
            if choice != "1":
                raise ValueError("Confirm or correct cultivated acreage")
            prepared = context["season"]
            context["cultivated_area"] = str(harvests.acreage(prepared["harvest"]["area_acres_at_harvest"] if prepared["harvest"] else prepared["area_acres"]))
            response = message("Enter total harvested kg.\nUp to 3 decimal places; 0 is allowed.")
            stage = "quantity"
            continue
        if stage == "area_value":
            context["cultivated_area"] = str(harvests.acreage(choice))
            response = message("Enter total harvested kg.\nUp to 3 decimal places; 0 is allowed.")
            stage = "quantity"
            continue
        if stage == "confirm":
            if choice != "1" or index != len(choices) + 1:
                raise ValueError("Explicit final confirmation required")
            return message("Harvest saved. View it in Planning History.\n0.Exit"), {}, context["entry"]
        if choice == "9" and (offset + 1) * 3 < len(items):
            offset += 1
            response = page(title, labels, offset)
            continue
        if choice not in ("1", "2", "3") or offset * 3 + int(choice) > len(items):
            raise ValueError("Invalid selection")
        item = items[offset * 3 + int(choice) - 1]
        offset = 0
        if stage == "plots":
            items = list_plans(farmer_id, item["plot_id"])
            context["plans"] = [(p["plan_id"], p["planting_year"], p["planting_season"]) for p in items]
            labels, title, stage = plan_labels(items), "Select season", "plans"
            response = page(title, labels)
        else:
            plan_id = item["plan_id"]
            context["plan_id"] = plan_id
            prepared = harvests.prepare_harvest(farmer_id, plan_id)
            context["season"] = prepared
            default_area = prepared["harvest"]["area_acres_at_harvest"] if prepared["harvest"] else prepared["area_acres"]
            response = message(f"Farm size this season:\n{harvests.acreage(default_area):.3f} acres\n\n"
                               "1. Confirm farm size\n2. Correct farm size\n0. Cancel")
            stage = "area"
    return response, context, None


def advance_harvest(phone_number, session_id, service_code, text):
    failure = {"authenticated": False, "response": SAFE_RESPONSES["verification_failed"]}
    try:
        if not valid_callback_text(text) or not re.match(r"2\*[0-9]{4}\*", text):
            return failure
        parts = text.split("*")
        position = len(parts)
        phone, key, tag, secret = auth._binding(phone_number, session_id, service_code)
        with ussd_transaction() as store:
            farmer, credential, session = auth._load(store, phone, key)
            auth._check_session(session, tag, service_code, auth._now())
            auth._verified_menu_state(farmer, credential, session, auth._now())
            for index, code in enumerate(("welcome", "pin_prompt", "pin_verified")):
                auth._check_prefix(store, key, index,
                                   fingerprint_input(secret, key, tag, "*".join(parts[:index])), code)
            history = {index: store.get_callback_result(key, index) for index in range(3, position)}
            if any(row is None or row["response_status"] != 200 for row in history.values()):
                raise ValueError("Incomplete callback history")
            previous = store.get_callback_result(key, position)
            if session["last_input_count"] != (position if previous else position - 1):
                raise ValueError("Invalid input position")

            def digest(index, context):
                raw = fingerprint_input(secret, key, tag, "*".join(parts[:index]))
                prior = store.get_callback_result(key, index - 1)["input_fingerprint"]
                payload = json.dumps(context, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")
                return hmac.digest(secret, b"farmadvis/harvest/v1\0" + prior + raw + payload, "sha256")

            # Final-save duplicates are recognized without replaying the write or
            # rebuilding a confirmation against a subsequently corrected harvest.
            saved = message("Harvest saved. View it in Planning History.\n0.Exit")
            if previous and previous["response_text"] == saved:
                if not hmac.compare_digest(previous["input_fingerprint"], digest(position, {})):
                    raise ValueError("Callback changed")
                return {"authenticated": False, "response": saved}
            if history and history[position - 1]["response_text"] == saved:
                if parts[-1] != "0":
                    raise ValueError("Invalid selection")
                response, context, pending = message("Goodbye.", end=True), {}, None
            else:
                def accept(index, response, context):
                    row = history[index]
                    if row["response_text"] != response or not hmac.compare_digest(row["input_fingerprint"], digest(index, context)):
                        raise ValueError("Menu or harvest changed")
                response, context, pending = render(farmer["farmer_id"], parts[2:], accept)
            current_digest = digest(position, context)
            if previous:
                if previous["response_text"] != response or not hmac.compare_digest(previous["input_fingerprint"], current_digest):
                    raise ValueError("Callback changed")
            else:
                if pending:
                    harvests.save_harvest(farmer["farmer_id"], pending["plan_id"], pending["data"],
                                         cursor=store.selection_cursor(), expected_area=pending["area"])
                store.store_callback_result(key, position, current_digest, "advice", auth._now(),
                                            expected_session=session, end_session=response.startswith("END"),
                                            response_text=response)
            auth._check_session(session, tag, service_code, auth._now())
        return {"authenticated": False, "response": response}
    except Exception:
        return failure
