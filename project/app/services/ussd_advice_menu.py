"""Bounded plain-text menus; all agricultural calculations stay in services."""

import math
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP


def validate_advice_text(text):
    if (not isinstance(text, str) or not text.isascii() or len(text) > 160
            or not text.startswith(("CON FarmAdvis\n", "END FarmAdvis\n"))
            or any(ord(c) < 32 and c != "\n" for c in text)):
        raise ValueError("Invalid USSD advice response")
    return text


def message(body, *, end=False):
    return validate_advice_text(("END" if end else "CON") + " FarmAdvis\n" + body)


def page(title, labels, number=0):
    start = number * 3
    if start >= len(labels):
        noun = "seasonal plans" if title == "Select season" else title.lower()
        return message("No " + noun + ". Use the farmer portal.", end=True)
    lines = [title]
    for index, label in enumerate(labels[start:start + 3], 1):
        safe = " ".join(str(label).encode("ascii", "ignore").decode().split())
        lines.append(f"{index}. {safe[:34]}")
    if start + 3 < len(labels):
        lines.append("9. More")
    lines.append("0. Exit")
    return message("\n".join(lines))


def _number(value):
    if value is None:
        return "n/a"
    if not math.isfinite(float(value)):
        raise ValueError("Invalid scenario value")
    return f"{value:.0f}" if abs(value) < 1e7 else f"{value:.2g}"


def _roi(value):
    number = _number(value)
    return ("+" if value is not None and float(value) > 0 else "") + number + "%"


def scenario_comparison(rows, number=0):
    # Display existing results only; retain global option numbers across pages.
    lines = []
    for index, row in enumerate(rows, 1):
        label = f"{index}. {row['scaling_percentage']}%"
        if row["status"] != "available":
            lines.append(f"{label:<7} N/A")
        else:
            lines.append(f"{label:<7} {_number(row['predicted_yield_kg_acre']):>4} {_roi(row['roi_percent']):>5}")
    title, footer = "Rate   Yield    ROI\n       kg/acre\n", "\n6.Saved 0.Exit"
    body = title + "\n".join(lines) + footer
    if len("CON FarmAdvis\n" + body) <= 160:
        if number != 0:
            raise ValueError("Invalid comparison page")
        return message(body)
    start = number * 3
    if number < 0 or start >= len(lines):
        raise ValueError("Invalid comparison page")
    body = title + "\n".join(lines[start:start + 3])
    if start + 3 < len(lines):
        body += "\n9. More"
    return message(body + footer)


def scenario_summary(row, *, saved=False):
    if row["status"] != "available":
        # The comparison service supplies plain-language explanations separately
        # from technical nutrient rates, which remain internal kg/ha values.
        explanation = row.get("unavailable_explanation") or "Reason not provided."
        return message(f"{row['scaling_percentage']}% unavailable.\n{explanation}\nCheck the farmer portal.", end=True)

    quantity = sum(p["quantity_kg"] for p in row["fertilizer"]["products"])
    return message(
        ("Saved " if saved else "") + f"{row['scaling_percentage']}%: {quantity:.4g}kg fertilizer\n"
        + f"Yield {_number(row['predicted_yield_kg_acre'])}kg/acre\n"
        + f"Crop {_number(row['expected_production_kg'])}kg\n"
        + f"Cost {_number(row['total_cost_kes'])}; rev {_number(row['revenue_kes'])} KES\n"
        + f"Profit {_number(row['net_profit_kes'])} KES; ROI {_roi(row['roi_percent'])}\nEstimate only.",
        end=True,
    )


def scenario_confirmation(prepared):
    """One review/save screen; the ledger binds the unrounded scenario data."""
    row = prepared["scenario"]
    quantity = sum(p["quantity_kg"] for p in row["fertilizer"]["products"])
    if not all(math.isfinite(float(value)) for value in (quantity, row["total_cost_kes"], row["net_profit_kes"])):
        raise ValueError("Invalid scenario value")
    warning = "Replaces saved choice.\n" if prepared["plan"].get("selection") else ""
    body = (f"{row['scaling_percentage']}% fertilizer ({quantity:.4g} kg)\n"
            f"Yield: {_number(row['predicted_yield_kg_acre'])} kg/acre\n"
            f"Cost: KES {row['total_cost_kes']:,.0f}\n"
            f"Profit: KES {row['net_profit_kes']:,.0f}\n"
            f"ROI: {_roi(row['roi_percent'])}\n" + warning + "1.Save 0.Back")
    if len("CON FarmAdvis\n" + body) > 160:
        # Short scientific notation is display-only; retain every decision field.
        compact = lambda value: "n/a" if value is None else (_number(value) if abs(value) < 10000 else f"{value:.2g}")
        roi = ("+" if row["roi_percent"] is not None and row["roi_percent"] > 0 else "") + compact(row["roi_percent"]) + "%"
        body = (f"{row['scaling_percentage']}% fertilizer ({compact(quantity)}kg)\n"
                f"Yield {compact(row['predicted_yield_kg_acre'])}kg/acre\n"
                f"Cost {compact(row['total_cost_kes'])} KES\n"
                f"Profit {compact(row['net_profit_kes'])} KES\nROI {roi}\n"
                + ("Replaces choice.\n" if warning else "") + "1.Save 0.Back")
    return message(body)


def plan_labels(plans):
    """Disambiguate repeated seasons by list order, without exposing record IDs."""
    labels = [f"{p['planting_season'].replace('_', ' ').title()} {p['planting_year']}" for p in plans]
    counts, seen = Counter(labels), Counter()
    result = []
    for label in labels:
        seen[label] += 1
        result.append(label + (f" ({seen[label]})" if counts[label] > 1 else ""))
    return result


def plot_label(plot):
    """Display-only acreage rounding; IDs and stored precision remain untouched."""
    area = Decimal(str(plot["area_acres"]))
    if not area.is_finite() or area <= 0:
        raise ValueError("Invalid plot area")
    rounded = area.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    value = format(rounded, ".2f").rstrip("0").rstrip(".")
    if rounded == 0: value = "<0.01"
    suffix = f" ({value} {'acre' if rounded == 1 else 'acres'})"
    name = " ".join(str(plot["plot_name"]).encode("ascii", "ignore").decode().split()) or "Unnamed plot"
    limit = 34 - len(suffix)
    if len(name) > limit: name = name[:limit - 3] + "..."
    return name + suffix
