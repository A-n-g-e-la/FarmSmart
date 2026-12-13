/* Farmer pages share existing authenticated APIs; no calculations are duplicated. */
(() => {
  "use strict";
  const el = (id) => document.getElementById(id), page = document.body.dataset.page;
  const nav = el("farmer-navigation"), toggle = el("navigation-toggle");
  toggle.addEventListener("click", () => {
    const expanded = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(expanded)); nav.classList.toggle("is-open", expanded);
  });
  nav.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { toggle.setAttribute("aria-expanded", "false"); nav.classList.remove("is-open"); toggle.focus(); }
  });
  if (el("pin-toggle")) el("pin-toggle").addEventListener("click", () => {
    const form = el("pin-form"); form.hidden = !form.hidden;
    el("pin-toggle").setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) el("pin-web-password").focus();
  });
  let chart = null;
  function draw(canvas, rows, status) {
    if (chart) { chart.destroy(); chart = null; }
    canvas.hidden = true;
    const available = rows.filter((r) => r.status === "available" && Number.isFinite(r.predicted_yield_kg_acre));
    if (!available.length) { status.textContent = "No yield estimates are available for this plan."; return; }
    if (!window.Chart) { status.textContent = "Chart unavailable. Read the estimates below."; return; }
    canvas.hidden = false;
    chart = new window.Chart(canvas, {type:"bar", data:{labels:available.map((r) => `${r.scaling_percentage}%`),
      datasets:[{label:"Estimated yield (kg/acre)",data:available.map((r) => r.predicted_yield_kg_acre),backgroundColor:"#387451",borderRadius:5}]},
      options:{responsive:true,maintainAspectRatio:false,animation:false,scales:{x:{title:{display:true,text:"Fertilizer application (% of your plan)"}},y:{beginAtZero:true,title:{display:true,text:"Estimated kg/acre"}}},plugins:{legend:{display:false}}}});
    status.textContent = "Current estimated maize yield (kg/acre). Recalculated with the current model and plan inputs; not the original saved prediction or a guaranteed harvest.";
  }
  if (page === "comparisons") {
    document.addEventListener("farmadvis:comparisons", (event) => draw(el("comparison-chart"),event.detail.scenarios,el("comparison-chart-status")));
    document.addEventListener("farmadvis:comparisons-cleared", () => {
      if (chart) { chart.destroy(); chart = null; } el("comparison-chart").hidden = true;
      el("comparison-chart-status").textContent = "Generate comparisons to view estimates.";
    });
  }
  if (!["overview","history"].includes(page)) return;
  let records = [], chartVersion = 0, loading = false;
  const season = (value) => ({long_rains:"Long rains", short_rains:"Short rains"}[value] || value);
  const choice = (row) => row.selection ? `${{0:"No fertilizer",75:"Reduced application",100:"Current farmer plan",125:"Increased application",150:"Higher application"}[row.selection.scaling_percentage] || "Preferred application"} (${row.selection.scaling_percentage}%)` : "No preferred option saved";
  async function api(url) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(),15000);
    try {
      const response = await fetch(url,{credentials:"same-origin",cache:"no-store",redirect:"error",headers:{Accept:"application/json"},signal:controller.signal});
      if (response.status === 401) throw Object.assign(new Error("Your session expired. Log in again."),{login:true});
      if (!response.ok) throw new Error("Records could not be loaded. Please retry.");
      const result = await response.json(); if (!result.ok) throw new Error("Records could not be loaded. Please retry.");
      return result.result ?? result;
    } finally { clearTimeout(timer); }
  }
  function failure(error) {
    el("workspace-error").textContent = error.name === "AbortError" ? "The request timed out. Please retry." : error.login ? "Your session expired. Log in again." : "Records could not be loaded. Please retry.";
    el("workspace-error").hidden = false; el("workspace-error").focus();
    el("workspace-login").hidden = !error.login;
    el("workspace-retry").hidden = Boolean(error.login);
  }
  function history() {
    const target = el("history-records"); target.replaceChildren();
    const rows = records.filter((p) => (!el("history-plot").value || String(p.plot_id) === el("history-plot").value) &&
      (!el("history-year").value || String(p.planting_year) === el("history-year").value));
    if (!rows.length) { target.textContent = "No seasonal plans match these filters."; return; }
    for (const p of rows) {
      const card = document.createElement("article"); card.className = "history-record";
      const heading = document.createElement("h3"); heading.textContent = `${p.plotName} / ${p.planting_year} ${season(p.planting_season)}`;
      const details = document.createElement("dl"); details.className = "history-details";
      const money = (value) => value == null || !Number.isFinite(Number(value)) ? "Not recorded" : `KES ${Number(value).toLocaleString(undefined,{maximumFractionDigits:2})}`;
      const fertilizerCost = p.fertilizers.every((f) => f.cost_kes != null && Number.isFinite(Number(f.cost_kes)))
        ? p.fertilizers.reduce((sum,f) => sum + Number(f.cost_kes),0) : null;
      for (const [label,value] of [["Plot area",FarmAdvisArea.format(p.area_acres)],["Maize variety",p.variety],
        ["Planned fertilizer and quantity",p.fertilizers.map((f) => `${f.product}: ${f.quantity_kg} kg`).join("; ") || "No fertilizer"],
        ["Planned fertilizer cost",money(fertilizerCost)],["Seed cost",money(p.seed_cost_kes)],
        ["Labour cost",money(p.labour_cost_kes)],["Other costs",money(p.other_cost_kes)],
        ["Saved fertilizer preference",choice(p)]]) {
        const group = document.createElement("div"), term = document.createElement("dt"), valueNode = document.createElement("dd");
        term.textContent = label; valueNode.textContent = value; group.append(term,valueNode); details.append(group);
      }
      const link = document.createElement("a"); link.href = `/farmer/workspace/plans?plot=${p.plot_id}&plan=${p.plan_id}`; link.textContent = "Open seasonal plan";
      link.className = "plot-secondary-button";
      card.append(heading,details,link);
      if (globalThis.FarmAdvisHarvests) FarmAdvisHarvests.append(p,card);
      target.append(card);
    }
  }
  async function loadChart() {
    const version = ++chartVersion, id = el("overview-plan").value;
    if (chart) { chart.destroy(); chart = null; } el("yield-chart").hidden = true; el("chart-values").replaceChildren();
    el("overview-estimates").hidden = !id;
    if (!id) { el("chart-status").textContent = "Create a seasonal plan to view estimated comparisons."; return; }
    el("overview-estimates").disabled = true;
    el("chart-status").textContent = "Loading estimates...";
    try {
      const result = await api(`/farmer/agricultural-plans/${id}/comparisons`);
      if (version !== chartVersion) return;
      draw(el("yield-chart"),result.scenarios,el("chart-status"));
      for (const row of result.scenarios) {
        const p = document.createElement("p"); p.textContent = `${row.scaling_percentage}%: ${row.status === "available" && Number.isFinite(row.predicted_yield_kg_acre) ? `${Number(row.predicted_yield_kg_acre).toLocaleString(undefined,{maximumFractionDigits:2})} kg/acre estimated` : "Unavailable"}`; el("chart-values").append(p);
      }
    } catch (error) { if (version === chartVersion) {
      el("chart-status").textContent = error.login ? "Your session expired. Log in again." : "Estimates unavailable. Choose another plan or retry current estimates.";
      if (error.login) failure(error);
    } }
    finally { if (version === chartVersion) el("overview-estimates").disabled = false; }
  }
  async function load() {
    if (loading) return; loading = true; el("workspace-retry").hidden = true; el("workspace-error").hidden = true; el("workspace-login").hidden = true;
    el("workspace-retry").disabled = true;
    chartVersion++;
    if (chart) { chart.destroy(); chart = null; }
    if (page === "overview") {
      for (const key of ["plots","acres","plans","choices"]) el(`summary-${key}`).textContent = "Not available yet";
      el("overview-plan").disabled = true; el("overview-plan").replaceChildren();
      el("overview-estimates").hidden = true;
      el("chart-status").textContent = "Loading seasonal plans...";
      el("yield-chart").hidden = true; el("chart-values").replaceChildren();
    } else el("history-records").replaceChildren();
    el("workspace-status").textContent = "Loading your records...";
    try {
      const {plots} = await api("/farmer/plots");
      const groups = await Promise.all(plots.map(async (plot) => {
        const plans = await api(`/farmer/plots/${plot.plot_id}/agricultural-plans`);
        let harvests = [], harvestUnavailable = false;
        if (page === "history" && globalThis.FarmAdvisHarvests) {
          try { harvests = await api(`/farmer/plots/${plot.plot_id}/harvests`); }
          catch (error) { if (error.login) throw error; harvestUnavailable = true; }
        }
        return plans.map((p) => ({...p,plotName:plot.plot_name,area_acres:plot.area_acres,harvestUnavailable,
          harvest:harvests.find((h) => h.plan_id === p.plan_id) || null}));
      }));
      records = groups.flat().sort((a,b) => b.planting_year-a.planting_year || (a.planting_season === b.planting_season ? b.plan_id-a.plan_id : a.planting_season === "short_rains" ? -1 : 1));
      el("workspace-status").textContent = records.length ? "Your stored records are up to date." : "No seasonal plans yet. Create a plot and seasonal plan to get started.";
      if (records.some((p) => p.harvestUnavailable)) {
        el("workspace-status").textContent = "Plans loaded. Some harvest records are unavailable; retry loading records.";
        el("workspace-retry").hidden = false;
      }
      if (page === "history") {
        el("history-plot").replaceChildren(new Option("All plots",""),...plots.map((p) => new Option(p.plot_name,String(p.plot_id))));
        el("history-year").replaceChildren(new Option("All years",""),...Array.from(new Set(records.map((p) => p.planting_year))).map((year) => new Option(String(year),String(year)))); history();
      } else {
        el("summary-plots").textContent = String(plots.length);
        // Sum stored decimal acreage in millionths; no silent loss of plot precision.
        const total = plots.reduce((sum,p) => { const [whole,frac=""] = p.area_acres.split("."); return sum+BigInt(whole)*1000000n+BigInt(frac.padEnd(6,"0")); },0n);
        el("summary-acres").textContent = FarmAdvisArea.format(`${total/1000000n}.${String(total%1000000n).padStart(6,"0")}`, false);
        el("summary-plans").textContent = String(records.length); el("summary-choices").textContent = String(records.filter((p) => p.selection).length);
        el("overview-plan").replaceChildren(new Option("Choose a seasonal plan",""),...records.map((p) => new Option(`${p.plotName} / ${p.planting_year} ${season(p.planting_season)}`,String(p.plan_id))));
        el("overview-plan").disabled = !records.length;
        // Only preselect existing records. Inference stays behind a deliberate
        // action because saved plans do not retain their original predictions.
        el("overview-plan").value = records.length ? String(records[0].plan_id) : "";
        el("overview-estimates").hidden = !records.length;
        el("overview-estimates").disabled = !records.length;
        el("chart-status").textContent = records.length
          ? "Latest season selected. Choose View current estimates to compare fertilizer options. Estimates use the current model and plan inputs; original predictions are not stored."
          : "Create a seasonal plan to view estimated comparisons.";
      }
    } catch (error) {
      failure(error); el("workspace-status").textContent = "";
      if (page === "overview") el("chart-status").textContent = "Seasonal plans unavailable. Reload your records to view current estimates.";
    }
    finally { loading = false; el("workspace-retry").disabled = false; }
  }
  el("workspace-retry").addEventListener("click",load);
  if (page === "history") for (const id of ["history-plot","history-year"]) el(id).addEventListener("change",history);
  else {
    el("overview-plan").addEventListener("change",loadChart);
    el("overview-estimates").addEventListener("click",loadChart);
  }
  load();
})();
