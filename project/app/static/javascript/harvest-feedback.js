/* Planning History harvest entry; the server owns validation and yield calculation. */
globalThis.FarmAdvisHarvests = {
  append(plan, card) {
    const node = (tag, text) => { const item = document.createElement(tag); if (text !== undefined) item.textContent = text; return item; };
    const panel = node("section"), summary = node("div"), action = node("button"), form = node("form");
    panel.className = "harvest-entry";
    action.className = "harvest-action";
    if (plan.harvestUnavailable) {
      panel.append(node("h4", "Actual harvest"), node("p", "Harvest records are unavailable. Reload records to try again. Your seasonal plan remains available."));
      card.append(panel); return;
    }
    const label = node("label", "Total harvested maize (kg)"), input = node("input");
    input.type = "text"; input.inputMode = "decimal"; input.required = true;
    input.pattern = "[0-9]+(\\.[0-9]{1,3})?"; input.maxLength = 32;
    label.append(input);
    const areaLabel = node("label", "Cultivated area this season (acres)"), areaInput = node("input");
    areaInput.type = "text"; areaInput.inputMode = "decimal"; areaInput.required = true;
    areaInput.pattern = "[0-9]+(\\.[0-9]{1,6})?"; areaInput.maxLength = 32;
    areaInput.name = "area_acres_at_harvest"; input.name = "harvested_quantity_kg";
    areaLabel.append(areaInput);
    const areaHelp = node("p", `Registered plot: ${FarmAdvisArea.format(plan.area_acres)}. Confirm or correct this season's cultivated area; up to six decimal places. Saving does not change your registered plot.`);
    const save = node("button", "Save"), cancel = node("button", "Cancel"), feedback = node("p");
    const login = node("a", "Log in again"); login.href = "/farmer/login-page"; login.hidden = true;
    save.type = "submit"; cancel.type = action.type = "button";
    feedback.setAttribute("role", "alert"); feedback.tabIndex = -1;
    feedback.className = "notice error-summary"; feedback.hidden = true;
    form.hidden = true; form.append(label, areaLabel, areaHelp, save, cancel, feedback, login);
    panel.append(node("h4", "Actual harvest"), summary, action, form); card.append(panel);
    let record = plan.harvest || null;
    function display() {
      summary.replaceChildren();
      const date = (value) => {
        // Interpret stored naive timestamps as UTC, then display Kenya time.
        const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) || /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value.replace(" ", "T") + "Z");
        return Number.isNaN(parsed.getTime()) ? "Date unavailable" : parsed.toLocaleString(undefined, {
          year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,timeZone:"Africa/Nairobi"
        }) + " EAT";
      };
      if (record) {
        const details = node("dl"); details.className = "history-details harvest-summary";
        const metric = (label, value) => {
          const item = node("div"); item.append(node("dt", label), node("dd", value)); details.append(item);
        };
        metric("Total harvested (kg)", `${record.harvested_quantity_kg} kg`);
        metric("Actual yield (kg/acre)", `${Number(record.actual_yield_kg_acre).toLocaleString(undefined,{maximumFractionDigits:3})} kg/acre`);
        metric("Cultivated acreage", FarmAdvisArea.format(record.area_acres_at_harvest));
        metric("Recorded date", date(record.created_at));
        if (record.updated_at !== record.created_at) metric("Updated date", date(record.updated_at));
        summary.append(details);
      } else summary.append(node("p", "Harvest not recorded."));
      summary.append(node("p", "Original predicted yield unavailable: no prediction was stored with this plan or fertilizer selection."));
      action.textContent = record ? "Correct Harvest" : "Record Harvest";
    }
    action.addEventListener("click", () => {
      input.value = record ? record.harvested_quantity_kg : "";
      areaInput.value = record ? record.area_acres_at_harvest : String(plan.area_acres);
      form.hidden = false; action.hidden = true; feedback.hidden = true; input.focus();
    });
    cancel.addEventListener("click", () => { form.hidden = true; action.hidden = false; action.focus(); });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      feedback.hidden = true; login.hidden = true;
      const fail = (text) => { feedback.textContent = text; feedback.hidden = false; feedback.focus(); };
      if (!/^[0-9]+(?:\.[0-9]{1,3})?$/.test(input.value) || input.value.length > 32 || Number(input.value) > 999999999.999) {
        fail("Enter nonnegative kilograms with up to three decimal places."); return;
      }
      if (!/^[0-9]+(?:\.[0-9]{1,6})?$/.test(areaInput.value) || areaInput.value.length > 32 || Number(areaInput.value) <= 0 || Number(areaInput.value) > 999999.999999) {
        fail("Enter positive cultivated acres with up to six decimal places."); return;
      }
      if (record && !window.confirm(`Replace the previous harvest quantity and acreage with these values? Seasonal area: ${FarmAdvisArea.format(areaInput.value)}.`)) return;
      save.disabled = cancel.disabled = input.disabled = areaInput.disabled = true;
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(),15000);
      try {
        const options = {credentials:"same-origin",cache:"no-store",redirect:"error",signal:controller.signal};
        const tokenResponse = await fetch("/farmer/agricultural-plans/csrf", options);
        if (tokenResponse.status === 401) { login.hidden = false; throw new Error("Your session expired."); }
        if (!tokenResponse.ok) throw new Error("Could not verify the form. Please retry.");
        const token = await tokenResponse.json();
        const response = await fetch(`/farmer/agricultural-plans/${plan.plan_id}/harvest`, {...options,method:"PUT",
          headers:{"Content-Type":"application/json","X-CSRF-Token":token.csrf_token},
          body:JSON.stringify({harvested_quantity_kg:input.value, area_acres_at_harvest:areaInput.value, expected_updated_at:record?.updated_at ?? null, confirm_replace:record !== null})});
        if (response.status === 401) { login.hidden = false; throw new Error("Your session expired."); }
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.message || "Harvest could not be saved.");
        record = result.result; plan.harvest = record; display();
        form.hidden = true; action.hidden = false; action.focus();
      } catch (error) { fail(error.name === "AbortError" ? "Request timed out. Your input is retained; retry saving." : error.message); }
      finally { clearTimeout(timer); save.disabled = cancel.disabled = input.disabled = areaInput.disabled = false; }
    });
    display();
  }
};
