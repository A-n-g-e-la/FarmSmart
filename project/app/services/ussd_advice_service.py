"""Authenticated plan navigation and explicitly confirmed scenario saving using the existing PIN/session callback ledger.

No selected-plot columns or extra session tables are needed. Each displayed page
must match its genuine prior callback, so changed lists never remap a choice.
"""

import hmac
import re
import json

from app.models.ussd_fingerprints import fingerprint_input
from app.models.ussd_repository import SAFE_RESPONSES, ussd_transaction
from app.services import ussd_authentication_service as auth
from app.services import agricultural_plan_service as plans
from app.services.farm_plot_service import get_farmer_plots
from app.services.ussd_advice_menu import (
    message, page, scenario_comparison, scenario_summary, scenario_confirmation, validate_advice_text, plot_label, plan_labels,
)


def _advice_digest(secret, key, tag, text, menu_context):
    # Bind hidden IDs and exact confirmation data without displaying references
    # or adding database fields. Identical labels cannot remap a choice.
    context = json.dumps(menu_context, ensure_ascii=True, sort_keys=True,
                         separators=(",", ":"), allow_nan=False).encode("ascii")
    return hmac.digest(secret, b"farmadvis/ussd/advice/v1\0" + fingerprint_input(secret, key, tag, text) + context, "sha256")


def _render(farmer_id, choices, history, plot_records=None, bind=None):
    context = {}
    def finish(response):
        if bind is not None: bind(len(choices) + 2, context)
        return response

    if choices == ["0"]:
        return finish(message("Goodbye.", end=True))
    if choices[0] != "1":
        return finish(message("Invalid selection. Dial again.", end=True))
    if plot_records is None:
        result = get_farmer_plots(farmer_id)
        if not result["ok"]: raise ValueError("Plots unavailable")
        plot_records = result["plots"]
    items = plot_records
    context["plots"] = [(p["plot_id"], p["plot_name"], p["area_acres"]) for p in items]
    labels = [plot_label(p) for p in items]
    stage, title, offset = "plots", "Plots (acres)", 0
    response = page(title, labels, offset)
    for position, choice in enumerate(choices[1:], 3):
        if bind is not None: bind(position, context)
        if not response.startswith("CON") or history[position] != response:
            raise ValueError("Menu changed")
        if choice == "0" and stage != "confirmation":
            return finish(message("Goodbye.", end=True))
        if choice == "9" and stage in ("plots", "plans") and (offset + 1) * 3 < len(items):
            offset += 1
            response = page(title, labels, offset)
            continue
        if stage == "confirmation":
            if choice == "0":
                context.pop("confirmation")
                stage = "scenarios"
                response = scenario_comparison(items, offset)
                continue
            if choice != "1":
                return finish(message("Invalid selection. Dial again.", end=True))
            if position != len(choices) + 1:
                raise ValueError("Confirmation must be the final input")
            return finish((message(f"Saved {prepared['scenario']['scaling_percentage']}%. View your choice in the farmer portal.", end=True),
                           (plan_id, prepared)))
        if stage == "scenarios":
            if choice == "9" and "\n9. More\n" in response:
                offset += 1
                response = scenario_comparison(items, offset)
                continue
            if choice == "6":
                plan = plans.get_plan(farmer_id, plan_id)
                saved = plan["selection"]
                if saved is None:
                    return finish(message("No saved choice. Select an option in the farmer portal.", end=True))
                row = next(r for r in items if r["scenario_id"] == saved["scenario_id"])
                return finish(scenario_summary(row, saved=True))
            if (choice not in [str(n) for n in range(1, len(items) + 1)]
                    or f"\n{choice}. " not in response):
                return finish(message("Invalid selection. Dial again.", end=True))
            selected = items[int(choice) - 1]
            if selected["status"] != "available":
                return finish(scenario_summary(selected))
            prepared = plans.prepare_scenario_selection(farmer_id, plan_id, selected["scenario_id"])
            if prepared["scenario"] != selected:
                raise ValueError("Comparison changed before confirmation")
            response = scenario_confirmation(prepared)
            context["confirmation"] = prepared
            stage = "confirmation"
            continue
        if choice not in ("1", "2", "3") or offset * 3 + int(choice) > len(items):
            return finish(message("Invalid selection. Dial again.", end=True))
        item = items[offset * 3 + int(choice) - 1]
        offset = 0
        if stage == "plots":
            items = plans.list_plans(farmer_id, item["plot_id"])
            context["plans"] = [(p["plan_id"], p["planting_year"], p["planting_season"]) for p in items]
            if len({p["plan_id"] for p in items}) != len(items):
                raise ValueError("Duplicate plan identifiers")
            labels = plan_labels(items)
            stage, title = "plans", "Select season"
            response = page(title, labels)
        else:
            plan_id = item["plan_id"]
            items = plans.compare_saved_plan(farmer_id, plan_id)["scenarios"]
            stage = "scenarios"
            response = scenario_comparison(items)
    return finish(response)


def advance_advice(phone_number, session_id, service_code, text):
    failure = {"authenticated": False, "response": SAFE_RESPONSES["verification_failed"]}
    try:
        if not isinstance(text, str) or len(text) > 128 or not re.fullmatch(r"1\*[0-9]{4}(?:\*[0-9]+){1,13}", text):
            return failure
        parts = text.split("*")
        position = len(parts)
        phone, key, tag, secret = auth._binding(phone_number, session_id, service_code)

        def load(store):
            farmer, credential, session = auth._load(store, phone, key)
            auth._check_session(session, tag, service_code, auth._now())
            previous = store.get_callback_result(key, position)
            auth._verified_menu_state(farmer, credential, session, auth._now())
            history = {}
            for index in range(position):
                prefix = fingerprint_input(secret, key, tag, "*".join(parts[:index]))
                if index < 3:
                    auth._check_prefix(store, key, index, prefix, ("welcome", "pin_prompt", "pin_verified")[index])
                else:
                    record = store.get_callback_result(key, index)
                    if record is None or record["response_status"] != 200:
                        raise ValueError("Invalid history")
                    validate_advice_text(record["response_text"])
                    history[index] = record
            if session["last_input_count"] != (position if previous else position - 1):
                raise ValueError("Invalid position")
            return farmer, credential, session, previous, history

        with ussd_transaction() as store:
            farmer, credential, session, previous, history = load(store)
            identity = farmer["farmer_id"]
            version = credential["pin_version"]
        # ML and plan reads run without credential/session locks held.
        result = get_farmer_plots(identity)
        if not result["ok"]: raise ValueError("Plots unavailable")
        plot_ids = tuple(p["plot_id"] for p in result["plots"])
        if any(type(pid) is not int or not 0 < pid < 2**64 for pid in plot_ids) or len(set(plot_ids)) != len(plot_ids):
            raise ValueError("Invalid plot identifiers")
        digests = {}
        def bind(index, context):
            digest = _advice_digest(secret, key, tag, "*".join(parts[:index]), context)
            if index in history and not hmac.compare_digest(history[index]["input_fingerprint"], digest):
                raise ValueError("Menu selection or confirmation changed")
            digests[index] = digest
        rendered = _render(identity, parts[2:], {i:r["response_text"] for i,r in history.items()}, result["plots"], bind)
        digest = digests[position]
        response, pending = rendered if isinstance(rendered, tuple) else (rendered, None)
        with ussd_transaction() as store:
            farmer, credential, session, previous, current_history = load(store)
            if farmer["farmer_id"] != identity or credential["pin_version"] != version or current_history != history:
                raise ValueError("Authorization changed")
            if previous:
                if (not hmac.compare_digest(previous["input_fingerprint"], digest)
                        or previous["response_status"] != 200 or previous["response_text"] != response):
                    raise ValueError("Replay mismatch")
            else:
                if pending is not None:
                    plan_id, prepared = pending
                    plans.select_scenario(identity, plan_id, prepared["scenario"]["scenario_id"],
                                          cursor=store.selection_cursor(), prepared=prepared)
                store.store_callback_result(key, position, digest, "advice", auth._now(),
                                            expected_session=session, end_session=response.startswith("END"),
                                            response_text=response)
            auth._check_session(session, tag, service_code, auth._now())
        return {"authenticated": False, "response": response}
    except Exception:
        return failure
