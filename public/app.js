const STATUS_LABELS = {
  operational: "Operational",
  degraded: "Degraded performance",
  partial_outage: "Partial outage",
  major_outage: "Major outage"
};
const INCIDENT_LABELS = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved"
};
const COMPONENT_ICONS = { website: "▣", api: "⌘", payments: "◇", notifications: "◉" };
let state;
let editingIncidentId = null;

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);
const dateLabel = (value) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
const publicUrl = () => `${location.origin}/?view=status`;
const mcpUrl = () => `${location.origin}/mcp`;

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "content-type": "application/json", ...(options.headers || {}) }
  });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(result?.error || `Request failed (${response.status})`);
  return result;
}

function toast(message, error = false) {
  const element = document.createElement("div");
  element.className = `toast${error ? " error" : ""}`;
  element.textContent = message;
  document.querySelector("#toast-region").append(element);
  setTimeout(() => element.remove(), 3500);
}

function componentPill(status) {
  return `<span class="status-pill status-${escapeHtml(status)}"><i></i>${escapeHtml(STATUS_LABELS[status] || status)}</span>`;
}

function renderDashboard() {
  document.querySelector("#today-label").textContent = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date()).toUpperCase();
  const active = state.incidents.filter((incident) => incident.status !== "resolved");
  const affected = state.components.filter((component) => component.status !== "operational").length;
  const health = state.components.length ? Math.round((state.components.length - affected) / state.components.length * 100) : 100;
  document.querySelector("#active-count").textContent = active.length;
  document.querySelector("#incident-count").textContent = active.length;
  document.querySelector("#active-caption").textContent = active.length ? `${active.length} need${active.length === 1 ? "s" : ""} attention` : "No active incidents";
  document.querySelector("#health-percent").textContent = health;
  document.querySelector("#health-count-caption").textContent = `${state.components.length - affected} of ${state.components.length} components operational`;
  document.querySelector(".public-url").textContent = publicUrl().replace(/^https?:\/\//, "");
  const healthBanner = document.querySelector("#health-banner");
  healthBanner.classList.toggle("has-issues", affected > 0);
  document.querySelector("#health-symbol").textContent = affected ? "!" : "✓";
  document.querySelector("#health-title").textContent = affected ? `${affected} component${affected === 1 ? "" : "s"} need attention` : "All systems operational";
  document.querySelector("#health-subtitle").textContent = affected ? "Your team is on it. Keep customers in the loop with an update." : "Everything is running smoothly. Nice work, team.";

  document.querySelector("#component-list").innerHTML = state.components.map((component) => `
    <div class="component-row">
      <span class="component-icon">${COMPONENT_ICONS[component.id] || "◈"}</span>
      <span class="component-name">${escapeHtml(component.name)}</span>
      ${componentPill(component.status)}
    </div>`).join("");

  const incidents = state.incidents.slice(0, 5);
  document.querySelector("#incident-list").innerHTML = incidents.length ? incidents.map((incident) => `
    <button class="incident-row" data-incident-id="${escapeHtml(incident.id)}" style="width:100%;border:0;background:transparent;text-align:left">
      <span class="incident-symbol ${incident.status === "resolved" ? "resolved" : ""}">${incident.status === "resolved" ? "✓" : "◷"}</span>
      <span class="incident-details">
        <span class="incident-title">${escapeHtml(incident.title)}</span>
        <span class="incident-meta"><span class="severity-label ${escapeHtml(incident.severity)}">${escapeHtml(incident.severity)}</span><span>·</span><span class="incident-state ${incident.status === "resolved" ? "resolved" : ""}">${escapeHtml(INCIDENT_LABELS[incident.status] || incident.status)}</span><span>·</span><span>${dateLabel(incident.updatedAt)}</span></span>
      </span>
      <span class="quiet-button">Edit&nbsp; →</span>
    </button>`).join("") : `<div class="empty-state"><span>✓</span><strong>Nothing to report</strong><small>New incidents will show up here.</small></div>`;
}

function openIncidentModal(incident = null) {
  editingIncidentId = incident?.id || null;
  const form = document.querySelector("#incident-form");
  form.reset();
  document.querySelector("#modal-title").textContent = incident ? "Edit incident" : "Create an incident";
  document.querySelector("#save-incident").innerHTML = incident ? "Save changes <span>✓</span>" : "Publish incident <span>↗</span>";
  document.querySelector("#modal-error").textContent = "";
  document.querySelector("#incident-title").value = incident?.title || "";
  document.querySelector("#incident-summary").value = incident?.summary || "";
  document.querySelector("#incident-severity").value = incident?.severity || "minor";
  document.querySelector("#edit-fields").hidden = !incident;
  document.querySelector("#incident-status").value = incident?.status || "investigating";
  document.querySelector("#incident-update").value = "";
  document.querySelector("#component-checks").innerHTML = state.components.map((component) => `
    <label class="component-check"><input type="checkbox" name="components" value="${escapeHtml(component.id)}" ${incident ? (incident.components.includes(component.id) ? "checked" : "") : ""}><span>${escapeHtml(component.name)}</span></label>`).join("");
  document.querySelector("#incident-modal").showModal();
}

function renderPublicPage() {
  document.body.innerHTML = `<div class="public-view">
    <header class="public-header">
      <a class="brand" href="/" aria-label="SignalDesk home"><span class="brand-mark"><span></span><span></span><span></span></span><span>signal<span class="brand-light">desk</span></span></a>
      <a class="public-dashboard-link" href="/">← Back to dashboard</a>
    </header>
    <main class="public-wrap" id="public-content"></main>
  </div>`;
  const active = state.incidents.filter((incident) => incident.status !== "resolved");
  const affected = state.components.some((component) => component.status !== "operational");
  const sorted = [...state.incidents].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  document.querySelector("#public-content").innerHTML = `
    <section class="public-hero ${affected ? "has-issues" : ""}">
      <div class="public-hero-top"><span>${affected ? "!" : "✓"}</span>${affected ? "Some systems are experiencing issues" : "All systems operational"}</div>
      <h1>Northstar service status</h1>
      <p>We're committed to keeping you informed when something isn't right.</p>
    </section>
    <section class="public-section">
      <h2>Service status</h2>
      ${state.components.map((component) => `<div class="public-component"><span>${escapeHtml(component.name)}</span>${componentPill(component.status)}</div>`).join("")}
    </section>
    <section class="public-section">
      <h2>Incident history</h2>
      ${sorted.length ? sorted.map((incident) => `<article class="public-incident">
        <div class="public-incident-head"><strong>${escapeHtml(incident.title)}</strong><span class="incident-state ${incident.status === "resolved" ? "resolved" : ""}">${escapeHtml(INCIDENT_LABELS[incident.status] || incident.status)}</span></div>
        <p>${escapeHtml(incident.summary)}</p>
        ${incident.updates.slice(0, 3).map((update) => `<div class="public-update"><small>${dateLabel(update.createdAt)} · ${escapeHtml(INCIDENT_LABELS[update.status] || update.status)}</small><p>${escapeHtml(update.message)}</p></div>`).join("")}
      </article>`).join("") : `<div class="public-empty">${active.length ? "No incident updates yet." : "No incidents reported. All clear!"}</div>`}
    </section>
    <footer class="public-footer">Powered by SignalDesk · Last checked just now</footer>`;
}

async function refresh() {
  state = await api("/api/state");
  if (new URLSearchParams(location.search).get("view") === "status") renderPublicPage();
  else renderDashboard();
}

function showConnect() {
  document.querySelector("#mcp-endpoint").textContent = mcpUrl();
  document.querySelector("#connect-modal").showModal();
}

document.addEventListener("click", async (event) => {
  const closeButton = event.target.closest(".modal-close,.modal-done,#cancel-modal");
  if (closeButton) {
    event.preventDefault();
    closeButton.closest("dialog").close();
    return;
  }
  if (event.target === document.querySelector("#incident-modal") || event.target === document.querySelector("#connect-modal")) {
    event.target.close();
    return;
  }
  if (event.target.closest("#new-incident-button")) return openIncidentModal();
  if (event.target.closest("#connect-button,#callout-connect")) return showConnect();
  if (event.target.closest(".copy-endpoint")) {
    try { await navigator.clipboard.writeText(mcpUrl()); toast("MCP server URL copied."); }
    catch { toast("Copy failed. Select and copy the server URL above.", true); }
    return;
  }
  if (event.target.closest("#copy-link")) {
    try { await navigator.clipboard.writeText(publicUrl()); toast("Public status page link copied."); }
    catch { toast("Copy failed. Use the View status page link instead.", true); }
    return;
  }
  if (event.target.closest("#manage-components")) {
    toast("Component health is updated automatically when an incident is created or resolved.");
    return;
  }
  const incidentRow = event.target.closest("[data-incident-id]");
  if (incidentRow && state) {
    const incident = state.incidents.find((item) => item.id === incidentRow.dataset.incidentId);
    if (incident) openIncidentModal(incident);
  }
});

document.querySelector("#incident-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const incident = {
    title: form.get("title"),
    summary: form.get("summary"),
    severity: form.get("severity"),
    components: form.getAll("components")
  };
  const button = document.querySelector("#save-incident");
  button.disabled = true;
  try {
    if (editingIncidentId) {
      await api(`/api/incidents/${encodeURIComponent(editingIncidentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ title: incident.title, summary: incident.summary, severity: incident.severity, status: form.get("status") })
      });
      const update = String(form.get("update") || "").trim();
      const current = state.incidents.find((item) => item.id === editingIncidentId);
      if (update || current.status !== form.get("status")) {
        await api(`/api/incidents/${encodeURIComponent(editingIncidentId)}/updates`, {
          method: "POST",
          body: JSON.stringify({ message: update || `Incident status changed to ${form.get("status")}.`, status: form.get("status") })
        });
      }
      toast("Incident updated and published.");
    } else {
      await api("/api/incidents", { method: "POST", body: JSON.stringify(incident) });
      toast("Incident published to your status page.");
    }
    document.querySelector("#incident-modal").close();
    await refresh();
  } catch (error) {
    document.querySelector("#modal-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

refresh().catch((error) => {
  document.body.innerHTML = `<main class="public-wrap"><section class="public-section"><h1>SignalDesk couldn't load</h1><p>${escapeHtml(error.message)} Check that the server is running, then refresh.</p></section></main>`;
});
