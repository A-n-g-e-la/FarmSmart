(() => {
  "use strict";
  const root = document.getElementById("officer-dashboard");
  if (!root) return;
  const el = (id) => document.getElementById(id);
  const page = root.dataset?.page || "legacy";
  const requestedFarmer = page !== "legacy" ? new URLSearchParams(window.location.search).get("farmer") : null;
  let initialSelection = false;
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
        + (selected && destination !== "overview" ? `?farmer=${selected}` : "");
    }
  }
  const list = el("assigned-farmers"), plots = el("farmer-plots");
  const refresh = el("farmers-refresh"), retry = el("plots-retry");
  const planRetry = el("plans-retry");
  const controllers = new Set();
  let farmers = [], selected = null, selectionVersion = 0, loadingList = false, stopped = false;
  let plotController;
  let planController, planRequest = 0, plotNames = new Map();
  const kes = (value) => "KES " + Number(value).toLocaleString("en-KE", {minimumFractionDigits:2, maximumFractionDigits:2});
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
    const target = id === "farmer-plots-error" && ["plans","choices"].includes(page) ? "dashboard-session" : id;
    if (target !== id) { el(target).textContent = value; el(target).hidden = !value; }
    if (value && focus) el(target).focus();
  }
  function clearDetails() {
    selectionVersion += 1;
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
    clearDetails();
    selected = null;
    farmers = [];
    selectionLinks();
    list.replaceChildren();
    el("assigned-count").textContent = "Not available";
    el("assigned-plot-count").textContent = "Not available";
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
      button.setAttribute("aria-controls", "farmer-plots-panel");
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
      for (const [label, value] of [["Area (acres)", plot.area_acres], ["County", plot.county],
        ["Sub-county", plot.sub_county], ["Ward", plot.ward], ["Location details", plot.location],
        ["Soil type", plot.soil_type], ["Farming type", plot.farming_type]]) {
        const row = node("div");
        row.append(node("dt", label), node("dd", value === null || value === undefined || value === "" ? "Not provided" : value));
        details.append(row);
      }
      if (page === "plots") {
        const disclosure = node("details"), summary = node("summary", "View plot details");
        disclosure.append(summary, details); card.append(disclosure);
      } else card.append(details);
      plots.append(card);
    }
  }
  async function selectFarmer(farmer, force = false) {
    if (stopped || loadingList || (!force && selected === farmer.farmer_id)) return;
    selected = farmer.farmer_id;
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
    if (el("selected-farmer-panel")) el("selected-farmer-panel").hidden = false;
    if (el("selected-farmer-info")) el("selected-farmer-info").textContent = `${farmer.phone_number || "Phone number not available"}. ${farmer.plot_count} registered plots. Records are read-only.`;
    selectionLinks();
    if (page === "farmers") return;
    el("farmer-plots-status").textContent = "Loading farm plots...";
    if (["plans","choices"].includes(page)) el("officer-plans-status").textContent = "Loading this farmer's records...";
    el("farmer-plots-panel").setAttribute("aria-busy", "true");
    plotController = new AbortController();
    try {
      const { status, data } = await read(`/officer/api/farmers/${farmer.farmer_id}/plots`, plotController);
      if (stopped || version !== selectionVersion) return;
      if (status === 404) {
        message("farmer-plots-error", "This farmer is no longer available to you. Refresh the farmer list.");
      } else if (status !== 200) {
        message("farmer-plots-error", "Farm plots are temporarily unavailable. Please try again.");
        retry.hidden = false;
      } else {
        if (!data || data.ok !== true || data.farmer_id !== selected || !Array.isArray(data.plots)) throw new Error("Invalid response");
        renderPlots(data.plots);
        plotNames = new Map(data.plots.map((plot) => [plot.plot_id, plot.plot_name]));
        if (page !== "plots") await loadPlans(farmer.farmer_id, version);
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
        if (!el("farmer-plots-error").hidden) el("farmer-plots-status").textContent = "";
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
      if (status !== 200 || !data || data.ok !== true || data.farmer_id !== farmerId || !Array.isArray(data.plans)) throw new Error();
      root.replaceChildren();
      const records = page === "choices" ? data.plans.filter((plan) => plan.selection) : data.plans;
      for (const plan of records) {
        const card = node("article", undefined, "officer-plot");
        const season = {long_rains:"Long rains", short_rains:"Short rains"}[plan.planting_season] || "Season not recorded";
        const plotName = plotNames.get(plan.plot_id) || "Plot";
        card.append(node("h3", `${plan.planting_year} / ${season} / ${plotName} (#${plan.plot_id})`));
        card.append(node("p", `Variety: ${plan.variety}. Area: ${plan.area_acres} acres. Selling price: ${kes(plan.farmgate_price_kes_kg)}/kg.`));
        card.append(node("p", `Whole-plot costs: seed ${kes(plan.seed_cost_kes)}; labour ${kes(plan.labour_cost_kes)}; other ${kes(plan.other_cost_kes)}.`));
        const products = node("ul");
        for (const product of plan.fertilizers) products.append(node("li", `${product.product}: ${product.quantity_kg} kg; N/P2O5/K2O ${product.grade.N}/${product.grade.P2O5}/${product.grade.K2O}; ${kes(product.cost_kes)}`));
        if (!plan.fertilizers.length) card.append(node("p", "No fertilizer products in this plan."));
        card.append(node("h4", "Original plan fertilizer inputs"));
        card.append(products, node("p", plan.selection ? `Farmer's saved choice: ${scenarioLabel(plan.selection)}.` : "No preferred option saved."));
        if (plan.selection) {
          const selectedProducts = node("ul");
          for (const product of plan.selection.fertilizer_products) selectedProducts.append(node("li", `${product.product}: ${product.quantity_kg} kg selected`));
          card.append(node("h4", "Saved preference fertilizer quantities"), selectedProducts);
        }
        root.append(card);
      }
      statusNode.textContent = page === "choices"
        ? (records.length ? "Saved preferred choices (read-only)." : "This farmer has no saved preferred choices.")
        : (records.length ? "Saved plans and choices (read-only)." : "This farmer has no saved plans.");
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
  async function loadFarmers() {
    if (stopped || loadingList) return;
    loadingList = true;
    refresh.disabled = true;
    clearDetails();
    selected = null;
    farmers = [];
    selectionLinks();
    list.replaceChildren();
    el("assigned-count").textContent = "Not available";
    el("assigned-plot-count").textContent = "Not available";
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
      renderFarmers();
      el("farmers-status").textContent = farmers.length ? "Select an assigned farmer to view their records." : "No farmers are currently assigned to you.";
      if (el("overview-status")) el("overview-status").textContent = farmers.length ? "Current assignment summary. Open a records page to select a farmer." : "No farmers are currently assigned to you.";
    } catch {
      if (!stopped) message("farmers-error", "Could not load assigned farmers. Check your connection and refresh the list.");
    } finally {
      loadingList = false;
      if (!stopped) {
        refresh.disabled = false;
        el("assigned-farmers-panel").setAttribute("aria-busy", "false");
        if (!el("farmers-error").hidden) {
          el("farmers-status").textContent = "";
          if (el("overview-status")) { el("overview-status").textContent = "Summary unavailable. Refresh to retry."; message("dashboard-session", "Assignment summary could not be loaded. Please retry."); }
        }
        if (!initialSelection && requestedFarmer && page !== "overview") {
          initialSelection = true;
          const farmer = farmers.find((row) => String(row.farmer_id) === requestedFarmer);
          if (farmer) await selectFarmer(farmer);
          else message("dashboard-session", "That farmer is not in your current assignment list. Choose an assigned farmer.");
        }
      }
    }
  }
  refresh.addEventListener("click", loadFarmers);
  el("overview-refresh")?.addEventListener("click", loadFarmers);
  planRetry.addEventListener("click", () => {
    if (!stopped && !loadingList && selected && !planRetry.hidden && !planRetry.disabled) {
      return loadPlans(selected, selectionVersion);
    }
  });
  retry.addEventListener("click", () => {
    const farmer = farmers.find((item) => item.farmer_id === selected);
    if (farmer && el("farmer-plots-panel").getAttribute("aria-busy") !== "true") return selectFarmer(farmer, true);
  });
  // Keep the existing logout implementation; discard dashboard data and pending
  // reads as soon as logout is requested, even if a response arrives late.
  el("officer-logout-button").addEventListener("click", () => stop(false));
  loadFarmers();
})();
