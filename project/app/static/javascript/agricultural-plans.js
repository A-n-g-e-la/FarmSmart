/* UI orchestration only: nutrient, yield and financial calculations run on the server. */
(() => {
  "use strict";
  const form = document.getElementById("agricultural-plan-form");
  if (!form) return;
  const el = (id) => document.getElementById(id);
  const workspacePage = document.body?.dataset?.page;
  const separatePage = workspacePage === "plans" || workspacePage === "comparisons";
  const predictionNotice = " Original predicted yield unavailable: no prediction was stored. Generate comparisons for current estimates.";
  let editorOpen = false, navigationConfirmed = false;
  const requestedPlan = separatePage ? new URLSearchParams(window.location.search).get("plan") : null;
  const predefinedGrades = JSON.parse(el("fertilizer-grades").textContent);
  const products = el("plan-products"), saved = el("saved-plan"), comparisons = el("plan-comparisons");
  // An older rendered page may lack this newer guidance paragraph. Restore it
  // without preventing the existing plot/plan controls from initializing.
  let comparisonEmpty = el("comparison-empty");
  if (!comparisonEmpty) {
    comparisonEmpty = document.createElement("p"); comparisonEmpty.id = "comparison-empty";
    comparisonEmpty.className = "hint"; comparisonEmpty.setAttribute("role","status");
    comparisons.before(comparisonEmpty);
  }
  let plotId = null, planId = null, revision = 0, busy = false, editorReady = false;
  let dirty = false, editRevision = 0;
  let selectedPlanValue = "";
  let plotName = "";
  // These navigation hints are optional on older rendered pages.
  const planListStatus = el("plan-list-status"), createPlanLink = el("create-seasonal-plan");
  function scenarioLabel(row) {
    const names = {0:"No fertilizer", 75:"Reduced application", 100:"Current farmer plan",
      125:"Increased application", 150:"Higher application"};
    return `${names[row.scaling_percentage] || "Fertilizer option"} (${row.scaling_percentage}%)`;
  }
  function showPlotName() {
    el("plan-plot-status").textContent = plotId ? `Plans for ${plotName || "selected plot"} #${plotId}`
      : "Select one of your plots above to manage its plans.";
  }
  function discardConfirmed() {
    return !dirty || window.confirm("You have unsaved changes. Discard them and continue?");
  }
  function syncControls() {
    if (separatePage) {
      form.hidden = !editorOpen || workspacePage === "comparisons";
      el("open-plan-editor").hidden = workspacePage !== "plans" || !editorReady;
      el("open-plan-editor").disabled = busy;
      el("open-plan-editor").textContent = planId ? "Edit Seasonal Plan" : "Create Seasonal Plan";
    }
    el("plan-fields").disabled = busy || !editorReady;
    saved.disabled = busy || !plotId;
    for (const id of ["compare-plan", "delete-plan", "save-plan-choice"]) {
      el(id).disabled = busy || !editorReady || !planId;
    }
    el("compare-plan").disabled ||= dirty;
    el("save-plan-choice").disabled ||= dirty;
  }
  function message(text, error = false, needsLogin = false) {
    el("plan-message").textContent = error ? "" : text;
    el("plan-error").textContent = error ? text : "";
    el("plan-error").hidden = !error;
    el("plan-login").hidden = !error || !needsLogin;
    if (error) el("plan-error").focus();
  }
  async function api(url, method = "GET", data) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const headers = {Accept: "application/json"};
      if (method !== "GET") {
        const tokenResponse = await fetch("/farmer/agricultural-plans/csrf", {credentials:"same-origin",cache:"no-store",redirect:"error",signal:controller.signal});
        if (!tokenResponse.ok) throw Object.assign(new Error("Your session could not be verified. Log in again."), {needsLogin:tokenResponse.status === 401});
        const token = await tokenResponse.json();
        headers["X-CSRF-Token"] = token.csrf_token; headers["Content-Type"] = "application/json";
      }
      const response = await fetch(url, {method,headers,credentials:"same-origin",cache:"no-store",redirect:"error",
        signal:controller.signal,...(data === undefined ? {} : {body:JSON.stringify(data)})});
      if (response.status === 401) throw Object.assign(new Error("Your session expired. Log in again."), {needsLogin:true});
      const result = await response.json();
      if (!response.ok || result.ok !== true) {
        if (response.status === 403) throw new Error("The request could not be verified. Try again.");
        if (response.status === 409) throw new Error("A plan already exists for this plot, year and season.");
        throw new Error(response.status === 400 ? (result.message || "Check the plan inputs.") : "The plan could not be loaded or saved. Refresh before retrying.");
      }
      return result.result;
    } finally { clearTimeout(timer); }
  }
  function clearComparisons(text = "Choose Compare fertilizer options to generate current estimates for the selected saved plan.") {
    document.dispatchEvent?.(new CustomEvent("farmadvis:comparisons-cleared")); comparisons.replaceChildren(); el("save-plan-choice").hidden = true;
    comparisonEmpty.textContent = text; comparisonEmpty.hidden = false;
  }
  function markEdited() {
    if (!editorReady) return;
    dirty = true; editRevision++; clearComparisons("Save your plan changes, then compare fertilizer options for new estimates."); syncControls();
    message("Unsaved changes. Save the plan before comparing fertilizer options.");
  }
  for (const event of ["input", "change"]) form.addEventListener(event, (event) => {
    if (["planting_year", "planting_season", "variety", "farmgate_price_kes_kg", "seed_cost_kes",
      "labour_cost_kes", "other_cost_kes", "product", "quantity_kg", "N", "P2O5", "K2O",
      "grade_mode", "price_mode", "price", "bag_weight_kg"].includes(event.target.name)) markEdited();
  });
  function resetEditor(ready = false) {
    dirty = false; editRevision++; editorOpen = false; navigationConfirmed = false;
    planId = null; editorReady = ready; form.reset(); products.replaceChildren(); clearComparisons();
    form.elements.planting_year.value = String(new Date().getFullYear());
    form.elements.planting_year.disabled = false; form.elements.planting_season.disabled = false;
    el("plan-editor-title").textContent = "New seasonal plan";
    el("saved-selection").textContent = "";
    if (separatePage) el("plan-summary").textContent = "";
    el("compare-plan").hidden = el("delete-plan").hidden = true;
    syncControls();
  }
  function addProduct(product = {}) {
    const row = el("plan-product-template").content.firstElementChild.cloneNode(true);
    const input = (name) => row.querySelector(`[name="${name}"]`);
    input("product").value = product.product || "";
    input("quantity_kg").value = product.quantity_kg ?? "";
    for (const key of ["N","P2O5","K2O"]) input(key).value = product.grade?.[key] ?? "";
    const grade = predefinedGrades[product.product?.toUpperCase()];
    const matchesDefault = grade && (!product.grade || ["N","P2O5","K2O"].every((key) => Number(product.grade[key]) === grade[key]));
    input("grade_mode").value = product.product && !matchesDefault ? "custom" : "predefined";
    const syncGrade = () => {
      const known = predefinedGrades[input("product").value.trim().toUpperCase()];
      const custom = input("grade_mode").value === "custom";
      row.querySelector(".custom-grade-fields").hidden = !custom;
      for (const key of ["N","P2O5","K2O"]) {
        input(key).disabled = !custom; input(key).required = custom;
        if (!custom) input(key).value = known?.[key] ?? "";
      }
      row.querySelector(".grade-summary").textContent = custom
        ? "Enter nitrogen, phosphorus and potassium percentages, including zeros."
        : known ? `Predefined grade: Nitrogen ${known.N}%, Phosphorus ${known.P2O5}%, Potassium ${known.K2O}%.`
          : "Choose a listed product, or select Custom product / override grade.";
    };
    input("product").addEventListener("input",syncGrade);
    input("product").addEventListener("change",syncGrade);
    input("grade_mode").addEventListener("change",syncGrade); syncGrade();
    const quote = product.pricing || {};
    const mode = ["price_kes_per_kg","price_kes_per_bag","total_cost_kes"].find((key) => Object.hasOwn(quote,key)) || "price_kes_per_kg";
    input("price_mode").value = mode; input("price").value = quote[mode] ?? "";
    input("bag_weight_kg").value = quote.bag_weight_kg ?? 50;
    const syncBag = () => {
      const bag = input("price_mode").value === "price_kes_per_bag";
      input("bag_weight_kg").disabled = !bag; input("bag_weight_kg").required = bag;
      row.querySelector(".bag-weight-field").hidden = !bag;
      row.querySelector(".price-label").textContent = input("price_mode").value === "total_cost_kes" ? "Total cost (KES)" : bag ? "Price (KES/bag)" : "Price (KES/kg)";
    };
    input("price_mode").addEventListener("change",syncBag); syncBag();
    row.querySelector(".remove-product").addEventListener("click",() => { if (!busy) { row.remove(); markEdited(); } });
    products.append(row);
  }
  async function loadPlans(id, version, selectedId = null) {
    const rows = await api(`/farmer/plots/${id}/agricultural-plans`);
    if (version !== revision) return;
    if (planListStatus) planListStatus.textContent = rows.length
      ? (workspacePage === "comparisons" ? "Choose a saved seasonal plan, then compare fertilizer options." : "Choose an existing plan to edit, or create a new seasonal plan.")
      : (workspacePage === "comparisons" ? "This plot has no seasonal plans. Create one in Seasonal Plans before generating comparisons." : "This plot has no seasonal plans. Choose Create Seasonal Plan to begin.");
    if (createPlanLink) { createPlanLink.hidden = workspacePage !== "comparisons" || rows.length > 0; createPlanLink.href = `/farmer/workspace/plans?plot=${id}`; }
    if (!selectedId && requestedPlan && rows.some((p) => String(p.plan_id) === requestedPlan)) selectedId = Number(requestedPlan);
    saved.replaceChildren(new Option(workspacePage === "comparisons" ? "Choose a saved seasonal plan" : "New seasonal plan", ""), ...rows.map((p) => new Option(`${p.planting_year} · ${p.planting_season === "long_rains" ? "Long rains" : "Short rains"} · ${p.variety}`, String(p.plan_id))));
    saved.value = selectedId ? String(selectedId) : "";
    selectedPlanValue = saved.value;
    if (selectedId) await loadPlan(selectedId,version);
    else resetEditor(true);
  }
  async function loadPlan(id, version) {
    resetEditor();
    const p = await api(`/farmer/agricultural-plans/${id}`);
    if (version !== revision) return;
    if (p.plot_id !== plotId || p.plan_id !== id) throw new Error("The selected plan could not be verified.");
    for (const name of ["planting_year","planting_season","variety","farmgate_price_kes_kg","seed_cost_kes","labour_cost_kes","other_cost_kes"]) form.elements[name].value = p[name];
    form.elements.planting_year.disabled = form.elements.planting_season.disabled = true;
    p.fertilizers.forEach(addProduct);
    if (separatePage) {
      el("plan-summary").textContent = `${p.planting_year} / ${p.planting_season === "long_rains" ? "Long rains" : "Short rains"} / ${p.variety}. ${p.fertilizers.map((item) => `${item.product}: ${item.quantity_kg} kg`).join("; ") || "No fertilizer"}. Expected maize price: KES ${p.farmgate_price_kes_kg}/kg. Seed: KES ${p.seed_cost_kes}; labour: KES ${p.labour_cost_kes}; other: KES ${p.other_cost_kes}.`;
    }
    el("plan-editor-title").textContent = "Edit saved seasonal plan";
    el("saved-selection").textContent = p.selection ? `Saved choice: ${scenarioLabel(p.selection)}.` : "No preferred option saved.";
    el("saved-selection").textContent += predictionNotice;
    el("compare-plan").hidden = el("delete-plan").hidden = false;
    planId = p.plan_id; editorReady = true; syncControls();
  }
  async function choosePlot(id, name = "") {
    const version = ++revision;
    plotId = id; plotName = name; resetEditor(); saved.replaceChildren(); selectedPlanValue = ""; message("");
    if (planListStatus) planListStatus.textContent = id ? "Loading seasonal plans..." : "";
    if (createPlanLink) createPlanLink.hidden = true;
    el("plan-workspace").hidden = !id;
    showPlotName();
    if (id) try { await loadPlans(id,version); } catch (error) { if (version === revision) { if (planListStatus) planListStatus.textContent = "Seasonal plans could not be loaded."; message(error.message,true,error.needsLogin); } }
  }
  // The plot picker asks before changing its own highlighted selection.
  document.addEventListener("farmadvis:before-plot-select",(event) => {
    if (event.detail.plotId !== plotId && !discardConfirmed()) event.preventDefault();
  });
  document.addEventListener("farmadvis:before-plots-refresh",(event) => {
    if (dirty && !event.detail?.automatic) {
      event.preventDefault();
      message("You have unsaved plan changes. Save them before refreshing plots.");
    }
  });
  document.addEventListener("farmadvis:plot-selected",(event) => {
    if (event.detail.plotId !== plotId) return choosePlot(event.detail.plotId,event.detail.plotName);
  });
  document.addEventListener("farmadvis:plots-refreshed",(event) => {
    if (event?.detail?.plotId === plotId) { plotName = event.detail.plotName || plotName; showPlotName(); }
    if (plotId && !busy && !dirty) return choosePlot(plotId,plotName);
  });
  if (separatePage) {
    el("open-plan-editor").addEventListener("click", () => {
      if (!busy && editorReady) { editorOpen = true; syncControls(); form.elements.variety.focus(); }
    });
    document.addEventListener("click", (event) => {
      const link = event.target.closest?.("a[href]");
      if (!link || link.getAttribute("href").startsWith("#") || event.ctrlKey || event.metaKey || link.target === "_blank") return;
      if (!discardConfirmed()) event.preventDefault();
      else navigationConfirmed = true;
    });
    document.addEventListener("farmadvis:logged-out", () => { navigationConfirmed = true; });
    window.addEventListener("beforeunload", (event) => {
      if (dirty && !navigationConfirmed) { event.preventDefault(); event.returnValue = ""; }
    });
  }
  // Successful logout navigates away; a failed attempt must not erase this draft.
  el("add-plan-product").addEventListener("click",() => {
    if (!busy && editorReady && products.children.length < 12) { addProduct(); markEdited(); }
  });
  saved.addEventListener("change",async () => {
    if (busy) return;
    if (saved.value === selectedPlanValue) return;
    if (!discardConfirmed()) { saved.value = selectedPlanValue; return; }
    selectedPlanValue = saved.value;
    const version = ++revision;
    message("");
    if (!saved.value) { resetEditor(Boolean(plotId)); return; }
    message("Loading selected plan...");
    try {
      await loadPlan(Number(saved.value),version);
      if (version === revision) message("");
    } catch (error) {
      if (version !== revision) return;
      resetEditor();
      message("The selected plan could not be loaded. Choose another plan or New seasonal plan. " + error.message,true,error.needsLogin);
    }
  });
  form.addEventListener("submit",async (event) => {
    event.preventDefault(); if (!plotId || busy || !editorReady) return;
    if (!form.reportValidity()) return;
    const id = plotId, editing = planId, version = revision;
    const data = Object.fromEntries(["planting_year","planting_season","variety","farmgate_price_kes_kg","seed_cost_kes","labour_cost_kes","other_cost_kes"].map((name) => [name,form.elements[name].value]));
    if (editing) { delete data.planting_year; delete data.planting_season; }
    data.fertilizers = []; data.prices = {};
    try {
      for (const row of products.children) {
        const value = (name) => row.querySelector(`[name="${name}"]`).value.trim();
        const product = value("product").toUpperCase(), mode = value("price_mode");
        const item = {product,quantity_kg:value("quantity_kg")};
        const grade = Object.fromEntries(["N","P2O5","K2O"].map((key) => [key,value(key)]));
        if (value("grade_mode") === "custom") {
          const values = Object.values(grade);
          if (values.some((v) => v === "")) throw new Error(`${product}: enter nitrogen, phosphorus and potassium percentages, including zeros.`);
          if (values.some((v) => !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 100)
              || values.reduce((sum, v) => sum + Number(v), 0) > 100) {
            throw new Error(`${product}: grade percentages must be between 0 and 100, with a total no greater than 100.`);
          }
          item.grade = grade;
        } else if (value("grade_mode") !== "predefined" || !Object.hasOwn(predefinedGrades, product)) {
          throw new Error(`${product}: choose Custom product / override grade and enter nitrogen, phosphorus and potassium percentages, including zeros.`);
        }
        if (mode === "total_cost_kes") item.total_cost_kes = value("price");
        else {
          const quote = {[mode]:value("price"),...(mode === "price_kes_per_bag" ? {bag_weight_kg:value("bag_weight_kg")} : {})};
          if (data.prices[product] && JSON.stringify(data.prices[product]) !== JSON.stringify(quote)) throw new Error("Use a supplied total cost for repeated products with different quotes.");
          data.prices[product] = quote;
        }
        data.fertilizers.push(item);
      }
      busy = true; syncControls();
      const result = await api(editing ? `/farmer/agricultural-plans/${editing}` : `/farmer/plots/${id}/agricultural-plans`,editing ? "PATCH" : "POST",data);
      if (version !== revision) return;
      message("Plan saved. Previous selections are cleared after an edit."); await loadPlans(id,version,result.plan_id);
    } catch (error) { if (version === revision) message(error.message,true,error.needsLogin); }
    finally { busy = false; syncControls(); }
  });
  el("compare-plan").addEventListener("click",async () => {
    if (!planId || busy || dirty) return;
    if (workspacePage === "plans") {
      window.location.assign(`/farmer/workspace/comparisons?plot=${plotId}&plan=${planId}`); return;
    }
    const id = planId, version = revision, edits = editRevision;
    busy = true; syncControls(); clearComparisons("Generating current comparisons...");
    try {
      const result = await api(`/farmer/agricultural-plans/${id}/comparisons`);
      if (version !== revision || edits !== editRevision || dirty) return;
      comparisonEmpty.hidden = true;
      document.dispatchEvent?.(new CustomEvent("farmadvis:comparisons", {detail:result}));
      for (const row of result.scenarios) {
        const card = document.createElement("article"); card.className = "scenario-card";
        const heading = document.createElement("h3"); heading.textContent = `${row.name} (${row.scaling_percentage}%)${row.is_current_plan ? " — current plan" : ""}`; card.append(heading);
        const productsText = document.createElement("p"); productsText.textContent = row.fertilizer.products.map((p) => `${p.product}: ${p.quantity_kg} kg`).join("; ") || "No fertilizer"; card.append(productsText);
        if (row.status !== "available") {
          const explanation = row.unavailable_explanation || "This option cannot currently be evaluated.";
          const nutrients = /^(Nitrogen|Phosphorus|Potassium)(?:, (?:Nitrogen|Phosphorus|Potassium))* outside model limits\.$/.test(explanation)
            ? explanation.replace(" outside model limits.", "").toLowerCase() : null;
          const text = document.createElement("p"); text.className = "scenario-unavailable";
          text.textContent = "Prediction unavailable for this fertilizer option. " + (nutrients
            ? `The ${nutrients} application ${nutrients.includes(",") ? "rates are" : "rate is"} outside the range supported by the current prediction model. This does not necessarily mean the fertilizer quantity is unsuitable for your farm.`
            : explanation);
          const details = document.createElement("details"), summary = document.createElement("summary"), reason = document.createElement("p");
          summary.textContent = "Model limit details"; reason.textContent = row.unavailable_reason || explanation;
          details.append(summary,reason); card.append(text,details);
        } else {
          const details = document.createElement("dl");
          for (const [label,key] of [["Yield (kg/acre)","predicted_yield_kg_acre"],["Production (kg)","expected_production_kg"],["Fertilizer cost (KES)","fertilizer_cost_kes"],["Total cost (KES)","total_cost_kes"],["Revenue (KES)","revenue_kes"],["Profit (KES)","net_profit_kes"],["ROI (%)","roi_percent"]]) {
            const group = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
            dt.textContent = label; dd.textContent = row[key] === null ? "Not defined (zero cost)" : Number(row[key]).toLocaleString(undefined,{maximumFractionDigits:2}); group.append(dt,dd); details.append(group);
          }
          card.append(details);
          const label = document.createElement("label"), radio = document.createElement("input");
          radio.type = "radio"; radio.name = "preferred-scenario"; radio.value = row.scenario_id;
          label.append(radio,document.createTextNode(" Choose this option")); card.append(label);
        }
        comparisons.append(card);
      }
      const note = document.createElement("details"), title = document.createElement("summary"), limitations = document.createElement("ul");
      title.textContent = "Prediction and comparison limitations";
      for (const warning of result.warnings) { const item = document.createElement("li"); item.textContent = warning; limitations.append(item); }
      note.append(title,limitations); comparisons.append(note);
      el("save-plan-choice").hidden = !result.scenarios.some((row) => row.status === "available");
      message("All evaluated options are shown. No option has been selected automatically.");
    } catch (error) { if (version === revision && edits === editRevision && !dirty) { clearComparisons(); message(error.message,true,error.needsLogin); } }
    finally { busy = false; syncControls(); }
  });
  el("save-plan-choice").addEventListener("click",async () => {
    if (!planId || busy || dirty) return;
    const choice = comparisons.querySelector('input[name="preferred-scenario"]:checked');
    if (!choice) { message("Choose an available option first.",true); return; }
    const id = planId, version = revision, edits = editRevision; busy = true; syncControls();
    try {
      const result = await api(`/farmer/agricultural-plans/${id}/selection`,"PUT",{scenario_id:choice.value});
      if (version === revision && edits === editRevision && !dirty) { el("saved-selection").textContent = `Saved choice: ${scenarioLabel(result)}.` + predictionNotice; message("Your choice was saved separately; the original plan is unchanged."); }
    } catch (error) { if (version === revision && edits === editRevision && !dirty) message(error.message,true,error.needsLogin); }
    finally { busy = false; syncControls(); }
  });
  el("delete-plan").addEventListener("click",async () => {
    if (!planId || busy || !window.confirm("Delete this seasonal plan and its saved choice?")) return;
    const id = planId, plot = plotId, version = revision; busy = true; syncControls();
    try { await api(`/farmer/agricultural-plans/${id}`,"DELETE",{}); if (version === revision) { resetEditor(); await loadPlans(plot,version); message("Seasonal plan deleted."); } }
    catch (error) { if (version === revision) message(error.message,true,error.needsLogin); }
    finally { busy = false; syncControls(); }
  });
  resetEditor();
})();
