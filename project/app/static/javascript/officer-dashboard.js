(() => {
  "use strict";
  const root = document.getElementById("officer-dashboard");
  if (!root) return;
  const el = (id) => document.getElementById(id);
  const page = root.dataset?.page || "legacy";
  let activeTab = root.dataset?.tab === "plans" ? "plans" : "plots";
  const requestedFarmer = page !== "legacy" ? new URLSearchParams(window.location.search).get("farmer") : null;
  let desiredFarmer = requestedFarmer;
  const nav = el("officer-navigation"), toggle = el("navigation-toggle");
  if (nav && toggle) {
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open)); nav.classList.toggle("is-open", open);
    });
    nav.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { nav.classList.remove("is-open"); toggle.setAttribute("aria-expanded", "false"); toggle.focus(); }
    });
  }
  function selectionLinks() {
    for (const link of document.querySelectorAll?.("[data-officer-destination]") || []) {
      const destination = link.getAttribute("data-officer-destination");
      link.href = (destination === "overview" ? "/officer/dashboard" : `/officer/workspace/${destination}`)
        + (selected ? `?farmer=${selected}` : "");
    }
  }
  const list = el("assigned-farmers"), plots = el("farmer-plots");
  const refresh = el("farmers-refresh"), retry = el("plots-retry");
  const planRetry = el("plans-retry");
  const withoutPlots = el("assigned-no-plots-count");
  const controllers = new Set();
  let farmers = [], selected = null, selectionVersion = 0, loadingList = false, stopped = false;
  let plotController;
  let planController, planRequest = 0, plotNames = new Map();
  let plotsReady = false, plansLoaded = false;
  let harvestChart = null, harvestRecords = [];
  let activityLoading = false;
  function harvestNumber(value) {
    return value == null || value === "" || !Number.isFinite(Number(value)) ? "Not recorded"
      : Number(value).toLocaleString("en-KE", {maximumFractionDigits:2});
  }
  function farmerPicker(show, focus = false) {
    el("assigned-farmers-panel").hidden = page === "overview" || Boolean(selected && !show);
    el("change-farmer")?.setAttribute("aria-expanded", String(Boolean(selected && show)));
    if (focus) {
      if (show) list.firstChild?.firstChild?.focus();
      else el("change-farmer")?.focus();
    }
  }
  function unavailableFarmer() {
    const previous = selected;
    clearDetails(); selected = null; desiredFarmer = null;
    farmers = farmers.filter((farmer) => farmer.farmer_id !== previous);
    renderFarmers(); farmerPicker(true); selectionLinks();
    el("farmer-plots-status").textContent = "Select an assigned farmer to view their records.";
    message("dashboard-session", "This farmer is no longer available to you. Refresh the list or choose another assigned farmer.");
  }
  function harvestDate(value) {
    if (!value) return "Not recorded";
    // Harvest service returns naive UTC. Match farmer history's interpretation
    // and explicit Nairobi display without changing stored values.
    const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) || /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value.replace(" ", "T") + "Z");
    return Number.isNaN(parsed.getTime()) ? "Date unavailable" : parsed.toLocaleString("en-KE", {
      year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Africa/Nairobi"
    }) + " EAT";
  }
  const recordTarget = () => page === "farmers" ? (activeTab === "plans" ? "officer-plans-panel" : "farmer-plots-panel")
    : page === "harvest" ? "harvest-panel" : page === "choices" ? "officer-plans-panel" : "farmer-plots-panel";
  function showRecordTab(tab, focus = false) {
    if (page !== "farmers" || stopped) return;
    activeTab = tab;
    el("farmer-plots-panel").hidden = tab !== "plots";
    el("officer-plans-panel").hidden = tab !== "plans";
    for (const name of ["plots","plans"]) {
      const button = el(`records-${name}-tab`);
      if (!button) continue;
      button.setAttribute("aria-selected", String(name === tab));
      button.setAttribute("tabindex", name === tab ? "0" : "-1");
      if (focus && name === tab) button.focus();
    }
    for (const item of list.children) item.firstChild.setAttribute("aria-controls", recordTarget());
    if (tab === "plans" && selected && plotsReady && !plansLoaded
        && el("officer-plans-panel").getAttribute("aria-busy") !== "true") return loadPlans(selected, selectionVersion);
  }
  const kes = (value) => "KES " + Number(value).toLocaleString("en-KE", {minimumFractionDigits:2, maximumFractionDigits:2});
  function acreage(value) {
    return FarmAdvisArea.format(value);
  }
  function scenarioLabel(row) {
    const names = {0:"No fertilizer", 75:"Reduced application", 100:"Current farmer plan",
      125:"Increased application", 150:"Higher application"};
    return `${names[row.scaling_percentage] || "Fertilizer option"} (${row.scaling_percentage}%)`;
  }

  function node(tag, value, className) {
    const item = document.createElement(tag);
    if (value !== undefined) item.textContent = value;
    if (className) item.className = className;
    return item;
  }
  function message(id, value, focus = true) {
    el(id).textContent = value; el(id).hidden = !value;
    // Plot names are loaded before plans; failures must remain visible on plan pages.
    const target = id === "farmer-plots-error" && (page === "choices" || page === "harvest" || (page === "farmers" && activeTab === "plans")) ? "dashboard-session" : id;
    if (target !== id) { el(target).textContent = value; el(target).hidden = !value; }
    if (value && focus) el(target).focus();
  }
  function clearDetails() {
    selectionVersion += 1;
    if (page === "harvest") {
      if (harvestChart) { harvestChart.destroy(); harvestChart = null; }
      harvestRecords = []; el("harvest-rows").replaceChildren(); el("harvest-chart").hidden = true;
      el("latest-harvest").hidden = true;
      el("latest-harvest-values").hidden = true;
      for (const key of ["quantity","yield","area"]) el(`latest-harvest-${key}`).textContent = "";
      el("harvest-plot").replaceChildren(); el("harvest-plot").disabled = true;
      el("harvest-status").textContent = "Select an assigned farmer.";
      message("harvest-error", ""); el("harvest-retry").hidden = true;
    }
    plotsReady = false; plansLoaded = false;
    if (plotController) plotController.abort();
    if (planController) planController.abort();
    planRequest++; plotNames.clear();
    planRetry.hidden = true; planRetry.disabled = false;
    message("officer-plans-error", "");
    el("officer-plans-panel").setAttribute("aria-busy", "false");
    plots.replaceChildren();
    el("officer-plans")?.replaceChildren();
    if (el("officer-plans-status")) el("officer-plans-status").textContent = "Select a farmer to view saved plans and choices.";
    el("selected-farmer").textContent = "";
    if (el("selected-farmer-panel")) el("selected-farmer-panel").hidden = true;
    if (el("selected-farmer-info")) el("selected-farmer-info").textContent = "";
    message("farmer-plots-error", "");
    retry.hidden = true;
    el("farmer-plots-panel").setAttribute("aria-busy", "false");
  }
  function stop(expired) {
    stopped = true;
    controllers.forEach((controller) => controller.abort());
    if (el("officer-activity")) {
      el("activity-plans").textContent = el("activity-harvests").textContent = "Not available";
      el("activity-recent").replaceChildren(); el("activity-status").textContent = "";
      el("activity-retry").hidden = true; message("activity-error", "");
      el("officer-activity").setAttribute("aria-busy", "false");
    }
    clearDetails();
    selected = null;
    farmers = [];
    farmerPicker(true);
    selectionLinks();
    list.replaceChildren();
    el("assigned-count").textContent = "Not available";
    el("assigned-plot-count").textContent = "Not available";
    if (withoutPlots) withoutPlots.textContent = "Not available";
    el("officer-data").hidden = true;
    refresh.disabled = true;
    message("dashboard-session", expired
      ? "Your session has expired or access is no longer available. Please log in again."
      : "Dashboard data cleared for logout. Reload the dashboard if logout does not complete.", expired);
    el(expired ? "officer-login-again" : "dashboard-reload").hidden = false;
  }
  async function read(url, controller) {
    controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, { method: "GET", credentials: "same-origin", cache: "no-store",
        redirect: "error", headers: { Accept: "application/json" }, signal: controller.signal });
      if (response.status === 401 && !stopped) stop(true);
      return { status: response.status, data: response.ok ? await response.json() : null };
    } finally {
      clearTimeout(timer);
      controllers.delete(controller);
    }
  }
  function renderFarmers() {
    list.replaceChildren();
    for (const farmer of farmers) {
      const button = node("button", undefined, "officer-button officer-farmer");
      button.type = "button";
      const active = farmer.farmer_id === selected;
      button.setAttribute("aria-pressed", String(active));
      button.setAttribute("aria-controls", recordTarget());
      button.append(node("span", farmer.name), node("span", farmer.phone_number || "Phone number not available", "farmer-contact"),
        node("span", `${farmer.plot_count} registered plots`, "farmer-count"));
      const indicator = node("span", "Selected farmer", "farmer-selected");
      indicator.hidden = !active;
      button.append(indicator);
      button.addEventListener("click", () => selectFarmer(farmer));
      const item = node("li");
      item.append(button);
      list.append(item);
    }
  }
  function renderPlots(records) {
    plots.replaceChildren();
    for (const plot of records) {
      const card = node("article", undefined, "officer-plot");
      card.append(node("h3", plot.plot_name));
      const details = node("dl");
      for (const [label, value] of [["Area", acreage(plot.area_acres)], ["County", plot.county],
        ["Sub-county", plot.sub_county], ["Ward", plot.ward], ["Location details", plot.location],
        ["Soil type", plot.soil_type], ["Farming type", plot.farming_type]]) {
        const row = node("div");
        row.append(node("dt", label), node("dd", value === null || value === undefined || value === "" ? "Not provided" : value));
        details.append(row);
      }
      if (page === "farmers") {
        const disclosure = node("details"), summary = node("summary", "View plot details");
        disclosure.addEventListener("toggle", () => { summary.textContent = disclosure.open ? "Hide plot details" : "View plot details"; });
        disclosure.append(summary, details); card.append(disclosure);
      } else card.append(details);
      plots.append(card);
    }
  }
  async function selectFarmer(farmer, force = false) {
    if (stopped || loadingList || !farmer) return;
    if (!force && selected === farmer.farmer_id) { farmerPicker(false,true); return; }
    selected = farmer.farmer_id; desiredFarmer = String(selected);
    clearDetails();
    const version = selectionVersion;
    // Update state without replacing focused native buttons during selection.
    Array.from(list.children).forEach((item, index) => {
      const active = farmers[index].farmer_id === selected;
      item.firstChild.setAttribute("aria-pressed", String(active));
      item.firstChild.lastChild.hidden = !active;
    });
    message("dashboard-session", "");
    el("selected-farmer").textContent = farmer.name;
    if (el("selected-farmer-panel")) el("selected-farmer-panel").hidden = page === "overview";
    if (el("selected-farmer-info")) el("selected-farmer-info").textContent = `${farmer.plot_count} registered plots`;
    farmerPicker(false,true);
    selectionLinks();
    el("farmer-plots-status").textContent = "Loading farm plots...";
    if (page === "harvest") el("harvest-status").textContent = "Loading this farmer's records...";
    if (page === "choices" || (page === "farmers" && activeTab === "plans")) el("officer-plans-status").textContent = "Loading this farmer's records...";
    el("farmer-plots-panel").setAttribute("aria-busy", "true");
    plotController = new AbortController();
    try {
      const { status, data } = await read(`/officer/api/farmers/${farmer.farmer_id}/plots`, plotController);
      if (stopped || version !== selectionVersion) return;
      if (status === 404) {
        unavailableFarmer();
      } else if (status !== 200) {
        message("farmer-plots-error", "Farm plots are temporarily unavailable. Please try again.");
        retry.hidden = false;
      } else {
        if (!data || data.ok !== true || data.farmer_id !== selected || !Array.isArray(data.plots)) throw new Error("Invalid response");
        renderPlots(data.plots);
        plotNames = new Map(data.plots.map((plot) => [plot.plot_id, plot.plot_name]));
        plotsReady = true;
        if (page === "harvest") {
          el("harvest-plot").replaceChildren(...data.plots.map((plot) => {
            const option = node("option", plot.plot_name); option.value = String(plot.plot_id); return option;
          }));
          el("harvest-plot").disabled = !data.plots.length;
          await loadHarvests(farmer.farmer_id, version);
        } else if (page !== "farmers" || activeTab === "plans") await loadPlans(farmer.farmer_id, version);
        if (stopped || version !== selectionVersion) return;
        el("farmer-plots-status").textContent = data.plots.length ? "Registered farm plots" : "This farmer has no registered farm plots.";
      }
    } catch {
      if (stopped || version !== selectionVersion) return;
      plots.replaceChildren();
      message("farmer-plots-error", "Could not load farm plots. Check your connection and try again.");
      retry.hidden = false;
    } finally {
      if (!stopped && version === selectionVersion) {
        el("farmer-plots-panel").setAttribute("aria-busy", "false");
        if (!el("farmer-plots-error").hidden) {
          el("farmer-plots-status").textContent = "";
          el("officer-plans-status").textContent = "";
          if (page === "harvest") el("harvest-status").textContent = "";
        }
      }
    }
  }
  function renderHarvests() {
    if (harvestChart) { harvestChart.destroy(); harvestChart = null; }
    const canvas = el("harvest-chart"); canvas.hidden = true;
    const rows = harvestRecords.filter((r) => String(r.plot_id) === el("harvest-plot").value)
      .sort((a,b) => a.planting_year-b.planting_year || (a.planting_season === b.planting_season ? 0 : a.planting_season === "long_rains" ? -1 : 1));
    const reported = rows.filter((r) => r.harvested_quantity_kg != null);
    const latest = reported.at(-1);
    el("latest-harvest").hidden = !el("harvest-plot").value;
    el("latest-harvest-values").hidden = !latest;
    el("latest-harvest-empty").hidden = Boolean(latest);
    el("latest-harvest-quantity").textContent = latest ? `${harvestNumber(latest.harvested_quantity_kg)} kg` : "";
    el("latest-harvest-yield").textContent = latest ? `${harvestNumber(latest.actual_yield_kg_acre)} kg/acre` : "";
    el("latest-harvest-area").textContent = latest ? acreage(latest.area_acres_at_harvest) : "";
    el("harvest-rows").replaceChildren();
    const labels = rows.map((r) => `${r.planting_year} ${{long_rains:"Long rains",short_rains:"Short rains"}[r.planting_season] || r.planting_season}`);
    rows.forEach((r,index) => {
      const tr = node("tr"), present = r.harvested_quantity_kg != null;
      const season = node("td", labels[index]);
      if (present) {
        const dates = node("details"), values = node("dl");
        for (const [label,value] of [["Recorded",r.created_at],["Updated",r.updated_at]]) {
          values.append(node("dt",label),node("dd",harvestDate(value)));
        }
        dates.append(node("summary","Recorded dates (EAT)"),values); season.append(dates);
      }
      tr.append(season);
      const values = [present ? `${harvestNumber(r.harvested_quantity_kg)} kg` : "Not recorded",
        present ? acreage(r.area_acres_at_harvest) : "Not recorded",
        present ? `${harvestNumber(r.actual_yield_kg_acre)} kg/acre` : "Not recorded"];
      values.forEach((value) => tr.append(node("td", value))); el("harvest-rows").append(tr);
    });
    el("harvest-status").textContent = !rows.length ? "No seasonal plans for this plot." : reported.length ? "" : "No harvests reported for this plot.";
    if (reported.length && window.Chart) {
      canvas.hidden = false;
      harvestChart = new window.Chart(canvas, {type:"line",data:{labels,datasets:[{label:"Actual yield (kg/acre)",
        data:rows.map((r) => r.harvested_quantity_kg == null ? null : r.actual_yield_kg_acre),spanGaps:false,
        showLine:reported.length > 1,pointRadius:5,pointHoverRadius:7,borderColor:"#387451",backgroundColor:"#387451"}]},
        options:{responsive:true,maintainAspectRatio:false,animation:false,
          plugins:{tooltip:{callbacks:{label:(context) => context.raw == null ? "Not recorded" : `Actual yield: ${harvestNumber(context.raw)} kg/acre`}}},
          scales:{y:{beginAtZero:true,title:{display:true,text:"kg/acre"}}}}});
    }
  }
  async function loadHarvests(farmerId, version) {
    const current = () => !stopped && version === selectionVersion && farmerId === selected;
    message("harvest-error", ""); el("harvest-retry").hidden = true;
    el("harvest-status").textContent = "Loading harvest records...";
    const controller = new AbortController();
    try {
      const {status,data} = await read(`/officer/api/farmers/${farmerId}/harvests`,controller);
      if (!current()) return;
      if (status === 404) { unavailableFarmer(); return; }
      if (status !== 200 || !data || !data.ok || data.farmer_id !== farmerId || !Array.isArray(data.harvests)) throw new Error();
      harvestRecords = data.harvests; renderHarvests();
    } catch {
      if (current()) {
        harvestRecords = []; renderHarvests(); el("harvest-status").textContent = "";
        message("harvest-error", "Could not load harvest records. Please retry."); el("harvest-retry").hidden = false;
      }
    }
  }
  async function loadPlans(farmerId, version) {
    const request = ++planRequest;
    const current = () => !stopped && version === selectionVersion && request === planRequest && farmerId === selected;
    if (planController) planController.abort();
    planController = new AbortController();
    const root = el("officer-plans"), statusNode = el("officer-plans-status");
    root.replaceChildren(); message("officer-plans-error", "");
    planRetry.hidden = true; planRetry.disabled = true;
    el("officer-plans-panel").setAttribute("aria-busy", "true");
    statusNode.textContent = "Loading saved seasonal plans...";
    try {
      const {status, data} = await read(`/officer/api/farmers/${farmerId}/plans`, planController);
      if (!current()) return;
      if (status === 404) { unavailableFarmer(); return; }
      if (status !== 200 || !data || data.ok !== true || data.farmer_id !== farmerId || !Array.isArray(data.plans)) throw new Error();
      root.replaceChildren();
      const records = page === "choices" ? data.plans.filter((plan) => plan.selection) : data.plans;
      for (const plan of records) {
        const card = node("article", undefined, "officer-plot");
        const season = {long_rains:"Long rains", short_rains:"Short rains"}[plan.planting_season] || "Season not recorded";
        const plotName = plotNames.get(plan.plot_id) || "Plot";
        card.append(node("h3", `${plan.planting_year} / ${season} / ${plotName} (#${plan.plot_id})`));
        if (page === "choices") {
          card.append(node("p", `Farmer: ${el("selected-farmer").textContent}. Area: ${acreage(plan.area_acres)}.`),
            node("p", `Farmer's selected option: ${scenarioLabel(plan.selection)}`, "saved-fertilizer-preference"));
          const selectedProducts = node("ul");
          for (const product of plan.selection.fertilizer_products) {
            const cost = Number.isFinite(product.cost_kes) ? `; saved fertilizer cost ${kes(product.cost_kes)}` : "";
            selectedProducts.append(node("li", `${product.product}: ${product.quantity_kg} kg selected${cost}`));
          }
          const originalProducts = node("ul");
          for (const product of plan.fertilizers) originalProducts.append(node("li", `${product.product}: ${product.quantity_kg} kg; planned fertilizer cost ${kes(product.cost_kes)}`));
          card.append(node("h4", "Original planned fertilizer inputs"));
          if (plan.fertilizers.length) card.append(originalProducts);
          else card.append(node("p", "No fertilizer products in the original plan."));
          card.append(node("h4", "Saved fertilizer quantities and costs"), selectedProducts);
          if (!plan.selection.fertilizer_products.length) card.append(node("p", "No fertilizer products in the saved choice."));
          if (plan.selection.selected_at) card.append(node("p", `Saved on: ${plan.selection.selected_at.replace("T", " ")}`));
          root.append(card);
          continue;
        }
        card.append(node("p", `Variety: ${plan.variety}. Area: ${acreage(plan.area_acres)}. Selling price: ${kes(plan.farmgate_price_kes_kg)}/kg.`));
        card.append(node("p", `Whole-plot costs: seed ${kes(plan.seed_cost_kes)}; labour ${kes(plan.labour_cost_kes)}; other ${kes(plan.other_cost_kes)}.`));
        const products = node("ul");
        for (const product of plan.fertilizers) products.append(node("li", `${product.product}: ${product.quantity_kg} kg; N ${product.grade.N}% / P₂O₅ ${product.grade.P2O5}% / K₂O ${product.grade.K2O}%; ${kes(product.cost_kes)}`));
        if (!plan.fertilizers.length) card.append(node("p", "No fertilizer products in this plan."));
        card.append(node("h4", "Original plan fertilizer inputs"));
        card.append(products, node("p", plan.selection ? `Farmer's saved choice: ${scenarioLabel(plan.selection)}.` : "No preferred option saved."));
        root.append(card);
      }
      statusNode.textContent = page === "choices"
        ? (records.length ? "Saved preferred choices (read-only)." : "This farmer has no saved fertilizer choices.")
        : (records.length ? "Saved plans and choices (read-only)." : "This farmer has no saved plans.");
      plansLoaded = true;
    } catch {
      if (current()) {
        root.replaceChildren(); statusNode.textContent = "";
        message("officer-plans-error", "Saved plans could not be loaded. Retry plans for this farmer.");
        planRetry.hidden = false;
      }
    } finally {
      if (current()) {
        planRetry.disabled = false;
        el("officer-plans-panel").setAttribute("aria-busy", "false");
      }
    }
  }
  async function loadActivity() {
    if (!el("officer-activity") || stopped || activityLoading) return;
    activityLoading = true;
    el("officer-activity").setAttribute("aria-busy", "true");
    el("activity-retry").hidden = true; el("activity-retry").disabled = true;
    message("activity-error", ""); el("activity-status").textContent = "Loading assigned farmer activity...";
    el("activity-plans").textContent = el("activity-harvests").textContent = "Not available";
    el("activity-recent").replaceChildren();
    try {
      const {status,data} = await read("/officer/api/activity",new AbortController());
      if (stopped) return;
      if (status !== 200 || !data || data.ok !== true
          || ![data.seasonal_plan_count,data.reported_harvest_count].every((value) => Number.isSafeInteger(value) && value >= 0)
          || !Array.isArray(data.recent_harvests) || data.recent_harvests.length > 5
          || data.recent_harvests.length > data.reported_harvest_count) throw new Error();
      for (const record of data.recent_harvests) {
        if (!record || typeof record.farmer_name !== "string" || !Number.isSafeInteger(record.planting_year)
            || (record.plot_name != null && typeof record.plot_name !== "string")) throw new Error();
      }
      el("activity-plans").textContent = data.seasonal_plan_count.toLocaleString("en-KE");
      el("activity-harvests").textContent = data.reported_harvest_count.toLocaleString("en-KE");
      for (const record of data.recent_harvests) {
        const season = {long_rains:"Long rains",short_rains:"Short rains"}[record.planting_season] || "Season not recorded";
        el("activity-recent").append(node("li", `${record.farmer_name || "Farmer name not recorded"} / ${record.plot_name || "Plot name not recorded"} / ${record.planting_year} ${season}`));
      }
      el("activity-status").textContent = data.recent_harvests.length ? "" : "No harvests have been reported by your assigned farmers.";
    } catch {
      if (!stopped) {
        message("activity-error", "Activity could not be loaded. Please retry.");
        el("activity-status").textContent = ""; el("activity-retry").hidden = false;
      }
    } finally {
      activityLoading = false;
      if (!stopped) { el("officer-activity").setAttribute("aria-busy", "false"); el("activity-retry").disabled = false; }
    }
  }
  async function loadFarmers() {
    if (stopped || loadingList) return;
    loadingList = true;
    refresh.disabled = true;
    if (el("overview-refresh")) { el("overview-refresh").hidden = true; el("overview-refresh").disabled = true; }
    if (el("overview-status")) el("overview-status").textContent = "Loading assignment summary...";
    clearDetails();
    selected = null;
    farmers = [];
    farmerPicker(true);
    selectionLinks();
    list.replaceChildren();
    el("assigned-count").textContent = "Not available";
    el("assigned-plot-count").textContent = "Not available";
    if (withoutPlots) withoutPlots.textContent = "Not available";
    el("farmer-plots-status").textContent = "Select a farmer to view their registered farm plots.";
    el("farmers-status").textContent = "Loading assigned farmers...";
    el("assigned-farmers-panel").setAttribute("aria-busy", "true");
    message("farmers-error", "");
    message("dashboard-session", "");
    try {
      const { status, data } = await read("/officer/api/farmers", new AbortController());
      if (stopped) return;
      if (status !== 200) {
        message("farmers-error", "Assigned farmers are temporarily unavailable. Please refresh the list.");
        return;
      }
      if (!data || data.ok !== true || !Array.isArray(data.farmers) || !data.farmers.every((farmer) =>
        Number.isSafeInteger(farmer.farmer_id) && farmer.farmer_id > 0 && typeof farmer.name === "string"
        && Number.isSafeInteger(farmer.plot_count) && farmer.plot_count >= 0)) throw new Error("Invalid response");
      const total = data.farmers.reduce((sum, farmer) => sum + farmer.plot_count, 0);
      if (!Number.isSafeInteger(total)) throw new Error("Invalid total");
      farmers = data.farmers;
      el("assigned-count").textContent = String(farmers.length);
      el("assigned-plot-count").textContent = String(total);
      if (withoutPlots) withoutPlots.textContent = String(farmers.filter((farmer) => farmer.plot_count === 0).length);
      renderFarmers();
      el("farmers-status").textContent = farmers.length ? "Select an assigned farmer to view their records." : "No farmers are currently assigned to you.";
      if (el("overview-status")) el("overview-status").textContent = farmers.length ? "" : "No farmers are currently assigned to you.";
    } catch {
      if (!stopped) message("farmers-error", "Could not load assigned farmers. Check your connection and refresh the list.");
    } finally {
      loadingList = false;
      if (!stopped) {
        refresh.disabled = false;
        el("assigned-farmers-panel").setAttribute("aria-busy", "false");
        if (!el("farmers-error").hidden) {
          el("farmers-status").textContent = "";
          if (el("overview-status")) { el("overview-status").textContent = ""; message("dashboard-session", "Assignment summary could not be loaded. Please retry."); }
        }
        if (el("overview-refresh")) {
          el("overview-refresh").hidden = el("farmers-error").hidden;
          el("overview-refresh").disabled = false;
        }
        if (el("farmers-error").hidden && desiredFarmer) {
          const farmer = farmers.find((row) => String(row.farmer_id) === desiredFarmer);
          if (farmer && page !== "overview") await selectFarmer(farmer);
          else if (farmer) { selected = farmer.farmer_id; selectionLinks(); }
          else {
            desiredFarmer = null; selected = null; selectionLinks(); farmerPicker(true);
            message("dashboard-session", "That farmer is not in your current assignment list. Choose an assigned farmer.");
          }
        }
      }
    }
  }
  if (page === "harvest") {
    el("harvest-plot").addEventListener("change", renderHarvests);
    el("harvest-retry").addEventListener("click", () => { if (!stopped && selected) return selectFarmer(farmers.find((f) => f.farmer_id === selected),true); });
  }
  el("change-farmer")?.addEventListener("click", () => {
    if (!stopped && selected) farmerPicker(el("assigned-farmers-panel").hidden,true);
  });
  refresh.addEventListener("click", loadFarmers);
  el("overview-refresh")?.addEventListener("click", loadFarmers);
  el("activity-retry")?.addEventListener("click",loadActivity);
  planRetry.addEventListener("click", () => {
    if (!stopped && !loadingList && selected && !planRetry.hidden && !planRetry.disabled) {
      return loadPlans(selected, selectionVersion);
    }
  });
  retry.addEventListener("click", () => {
    const farmer = farmers.find((item) => item.farmer_id === selected);
    if (farmer && el("farmer-plots-panel").getAttribute("aria-busy") !== "true") return selectFarmer(farmer, true);
  });
  for (const [index,name] of ["plots","plans"].entries()) {
    const tab = el(`records-${name}-tab`);
    tab?.addEventListener("click", () => showRecordTab(name));
    tab?.addEventListener("keydown", (event) => {
      if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
      event.preventDefault();
      return showRecordTab(event.key === "Home" ? "plots" : event.key === "End" ? "plans" : ["plots","plans"][1-index], true);
    });
  }
  showRecordTab(activeTab);
  // Keep the existing logout implementation; discard dashboard data and pending
  // reads as soon as logout is requested, even if a response arrives late.
  el("officer-logout-button").addEventListener("click", () => stop(false));
  loadFarmers();
  if (page === "overview") loadActivity();
})();
