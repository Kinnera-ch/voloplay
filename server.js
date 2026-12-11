const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data", "store.json");
const PUBLIC_DIR = path.join(__dirname, "public");

const COMPONENTS = [
  { id: "website", name: "Customer dashboard", status: "operational" },
  { id: "api", name: "Core API", status: "operational" },
  { id: "payments", name: "Payments", status: "operational" },
  { id: "notifications", name: "Notifications", status: "operational" }
];
const INCIDENT_STATUSES = ["investigating", "identified", "monitoring", "resolved"];
const SEVERITIES = ["minor", "major", "critical"];
const COMPONENT_STATUSES = ["operational", "degraded", "partial_outage", "major_outage"];

function makeSeed() {
  const now = new Date().toISOString();
  return {
    components: structuredClone(COMPONENTS),
    incidents: [{
      id: "inc_welcome",
      title: "Welcome to your status page",
      severity: "minor",
      status: "resolved",
      summary: "This is a sample incident. Edit it or create a new one to try SignalDesk.",
      components: ["website"],
      createdAt: now,
      updatedAt: now,
      updates: [{ id: "upd_welcome", message: "Your status page is ready. Connect Claude to report your next incident.", status: "resolved", createdAt: now }]
    }]
  };
}

function clone(value) {
  return structuredClone(value);
}

function createStore(filePath = DATA_FILE) {
  let writeQueue = Promise.resolve();

  async function read() {
    try {
      return JSON.parse(await fs.readFile(filePath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const initial = makeSeed();
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, JSON.stringify(initial, null, 2));
      return initial;
    }
  }

  async function mutate(mutator) {
    const operation = writeQueue.then(async () => {
      const state = await read();
      const result = await mutator(state);
      const temporaryPath = `${filePath}.${process.pid}.tmp`;
      await fs.writeFile(temporaryPath, JSON.stringify(state, null, 2));
      await fs.rename(temporaryPath, filePath);
      return clone(result === undefined ? state : result);
    });
    writeQueue = operation.catch(() => {});
    return operation;
  }

  function getState() {
    return read().then(clone);
  }

  function createIncident(input) {
    return mutate((state) => {
      const now = new Date().toISOString();
      const incident = {
        id: `inc_${crypto.randomUUID().slice(0, 8)}`,
        title: input.title,
        severity: input.severity,
        status: "investigating",
        summary: input.summary,
        components: input.components,
        createdAt: now,
        updatedAt: now,
        updates: [{ id: `upd_${crypto.randomUUID().slice(0, 8)}`, message: input.summary, status: "investigating", createdAt: now }]
      };
      state.incidents.unshift(incident);
      for (const component of state.components) {
        if (incident.components.includes(component.id)) component.status = input.severity === "critical" ? "major_outage" : "degraded";
      }
      return incident;
    });
  }

  function updateIncident(id, changes) {
    return mutate((state) => {
      const incident = state.incidents.find((item) => item.id === id);
      if (!incident) return null;
      Object.assign(incident, changes, { updatedAt: new Date().toISOString() });
      return incident;
    });
  }

  function addUpdate(id, message, status) {
    return mutate((state) => {
      const incident = state.incidents.find((item) => item.id === id);
      if (!incident) return null;
      const now = new Date().toISOString();
      incident.status = status || incident.status;
      incident.updatedAt = now;
      incident.updates.unshift({ id: `upd_${crypto.randomUUID().slice(0, 8)}`, message, status: incident.status, createdAt: now });
      if (incident.status === "resolved") {
        for (const componentId of incident.components) {
          const stillAffected = state.incidents.some((other) =>
            other.id !== incident.id && other.status !== "resolved" && other.components.includes(componentId));
          if (!stillAffected) {
            const component = state.components.find((item) => item.id === componentId);
            if (component) component.status = "operational";
          }
        }
      }
      return incident;
    });
  }

  function setComponentStatus(id, status) {
    return mutate((state) => {
      const component = state.components.find((item) => item.id === id);
      if (!component) return null;
      component.status = status;
      return component;
    });
  }

  return { getState, createIncident, updateIncident, addUpdate, setComponentStatus };
}

const TOOL_DEFINITIONS = [
  {
    name: "create_incident",
    description: "Create a real incident on the team's live public status page. Use when an issue needs to be communicated to customers.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short customer-facing incident title" },
        severity: { type: "string", enum: SEVERITIES },
        summary: { type: "string", description: "Clear first update explaining what customers may experience" },
        components: { type: "array", items: { type: "string", enum: COMPONENTS.map((item) => item.id) }, description: "Affected component IDs" }
      },
      required: ["title", "severity", "summary", "components"],
      additionalProperties: false
    }
  },
  {
    name: "post_incident_update",
    description: "Post a customer-facing update to an existing incident and optionally advance its status.",
    inputSchema: {
      type: "object",
      properties: {
        incident_id: { type: "string" },
        message: { type: "string", description: "The update customers will see" },
        status: { type: "string", enum: INCIDENT_STATUSES }
      },
      required: ["incident_id", "message"],
      additionalProperties: false
    }
  },
  {
    name: "list_incidents",
    description: "Read incidents and current component health from the live status page.",
    inputSchema: {
      type: "object",
      properties: { status: { type: "string", enum: INCIDENT_STATUSES } },
      additionalProperties: false
    }
  },
  {
    name: "set_component_status",
    description: "Set a service component's health status on the public status page.",
    inputSchema: {
      type: "object",
      properties: {
        component_id: { type: "string", enum: COMPONENTS.map((item) => item.id) },
        status: { type: "string", enum: COMPONENT_STATUSES }
      },
      required: ["component_id", "status"],
      additionalProperties: false
    }
  }
];

function jsonResponse(response, status, value, headers = {}) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) {
      const error = new Error("Request body must be smaller than 1 MB.");
      error.status = 413;
      throw error;
    }
  }
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

function validateIncident(body, state) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const summary = typeof body.summary === "string" ? body.summary.trim() : "";
  const severity = body.severity;
  const components = body.components;
  if (!title || title.length > 120) return "Title is required and must be 120 characters or fewer.";
  if (!summary || summary.length > 2000) return "Summary is required and must be 2,000 characters or fewer.";
  if (!SEVERITIES.includes(severity)) return `Severity must be one of: ${SEVERITIES.join(", ")}.`;
  if (!Array.isArray(components) || components.length === 0 || components.some((id) => !state.components.some((item) => item.id === id))) {
    return "Choose at least one valid affected component.";
  }
  return null;
}

function validateMessage(message) {
  if (typeof message !== "string" || !message.trim() || message.trim().length > 2000) {
    return "Message is required and must be 2,000 characters or fewer.";
  }
  return null;
}

function toolText(value) {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function toolError(message) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function createServer({ store = createStore() } = {}) {
  async function callTool(name, args) {
    const state = await store.getState();
    switch (name) {
      case "create_incident": {
        const error = validateIncident(args, state);
        if (error) return toolError(error);
        const incident = await store.createIncident({
          title: args.title.trim(),
          severity: args.severity,
          summary: args.summary.trim(),
          components: [...new Set(args.components)]
        });
        return toolText({ message: "Incident created and published to the live status page.", incident });
      }
      case "post_incident_update": {
        const error = validateMessage(args.message);
        if (error) return toolError(error);
        if (args.status && !INCIDENT_STATUSES.includes(args.status)) return toolError("Invalid incident status.");
        const incident = await store.addUpdate(args.incident_id, args.message.trim(), args.status);
        return incident ? toolText({ message: "Incident update published.", incident }) : toolError("Incident not found.");
      }
      case "list_incidents": {
        if (args.status && !INCIDENT_STATUSES.includes(args.status)) return toolError("Invalid incident status.");
        const result = await store.getState();
        return toolText({
          components: result.components,
          incidents: result.incidents.filter((item) => !args.status || item.status === args.status)
        });
      }
      case "set_component_status": {
        if (!COMPONENT_STATUSES.includes(args.status)) return toolError("Invalid component status.");
        const component = await store.setComponentStatus(args.component_id, args.status);
        return component ? toolText({ message: "Component status updated on the live page.", component }) : toolError("Component not found.");
      }
      default:
        return toolError(`Unknown tool: ${name}`);
    }
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    try {
      if (url.pathname === "/health") {
        return jsonResponse(response, 200, { ok: true, service: "SignalDesk" });
      }

      if (url.pathname === "/mcp") {
        if (request.method !== "POST") {
          response.writeHead(405, { Allow: "POST", "content-type": "text/plain; charset=utf-8" });
          return response.end("Use POST for the stateless MCP endpoint.");
        }
        const rpc = await readJson(request);
        const sendRpc = (result) => jsonResponse(response, 200, { jsonrpc: "2.0", id: rpc.id ?? null, result });
        if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
          return jsonResponse(response, 400, { jsonrpc: "2.0", id: rpc.id ?? null, error: { code: -32600, message: "Invalid JSON-RPC request" } });
        }
        if (rpc.method === "initialize") {
          return sendRpc({
            protocolVersion: rpc.params?.protocolVersion || "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "signaldesk", version: "1.0.0" }
          });
        }
        if (rpc.method === "notifications/initialized" || rpc.method === "notifications/cancelled") {
          response.writeHead(202);
          return response.end();
        }
        if (rpc.method === "ping") return sendRpc({});
        if (rpc.method === "tools/list") return sendRpc({ tools: TOOL_DEFINITIONS });
        if (rpc.method === "tools/call") {
          const name = rpc.params?.name;
          const args = rpc.params?.arguments || {};
          const result = await callTool(name, args);
          return sendRpc(result);
        }
        if (rpc.id === undefined) {
          response.writeHead(202);
          return response.end();
        }
        return jsonResponse(response, 200, {
          jsonrpc: "2.0", id: rpc.id,
          error: { code: -32601, message: `Method not found: ${rpc.method}` }
        });
      }

      if (url.pathname.startsWith("/api/")) {
        if (request.method === "GET" && url.pathname === "/api/state") {
          return jsonResponse(response, 200, await store.getState());
        }
        if (request.method === "POST" && url.pathname === "/api/incidents") {
          const body = await readJson(request);
          const state = await store.getState();
          const error = validateIncident(body, state);
          if (error) return jsonResponse(response, 400, { error });
          const incident = await store.createIncident({
            title: body.title.trim(), severity: body.severity,
            summary: body.summary.trim(), components: [...new Set(body.components)]
          });
          return jsonResponse(response, 201, incident);
        }
        const updateMatch = url.pathname.match(/^\/api\/incidents\/([^/]+)\/updates$/);
        if (request.method === "POST" && updateMatch) {
          const body = await readJson(request);
          const error = validateMessage(body.message);
          if (error) return jsonResponse(response, 400, { error });
          if (body.status && !INCIDENT_STATUSES.includes(body.status)) return jsonResponse(response, 400, { error: "Invalid incident status." });
          const incident = await store.addUpdate(decodeURIComponent(updateMatch[1]), body.message.trim(), body.status);
          return incident ? jsonResponse(response, 201, incident) : jsonResponse(response, 404, { error: "Incident not found." });
        }
        const incidentMatch = url.pathname.match(/^\/api\/incidents\/([^/]+)$/);
        if (request.method === "PATCH" && incidentMatch) {
          const body = await readJson(request);
          const changes = {};
          if (body.title !== undefined) {
            if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 120) return jsonResponse(response, 400, { error: "Title is required and must be 120 characters or fewer." });
            changes.title = body.title.trim();
          }
          if (body.summary !== undefined) {
            if (typeof body.summary !== "string" || !body.summary.trim() || body.summary.trim().length > 2000) return jsonResponse(response, 400, { error: "Summary is required and must be 2,000 characters or fewer." });
            changes.summary = body.summary.trim();
          }
          if (body.severity !== undefined) {
            if (!SEVERITIES.includes(body.severity)) return jsonResponse(response, 400, { error: "Invalid severity." });
            changes.severity = body.severity;
          }
          if (body.status !== undefined) {
            if (!INCIDENT_STATUSES.includes(body.status)) return jsonResponse(response, 400, { error: "Invalid incident status." });
            changes.status = body.status;
          }
          const incident = await store.updateIncident(decodeURIComponent(incidentMatch[1]), changes);
          return incident ? jsonResponse(response, 200, incident) : jsonResponse(response, 404, { error: "Incident not found." });
        }
        return jsonResponse(response, 404, { error: "API route not found." });
      }

      const fileNames = {
        "/": "index.html",
        "/index.html": "index.html",
        "/styles.css": "styles.css",
        "/app.js": "app.js"
      };
      const fileName = fileNames[url.pathname];
      if (!fileName) return jsonResponse(response, 404, { error: "Not found." });
      const contentTypes = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
      const content = await fs.readFile(path.join(PUBLIC_DIR, fileName));
      response.writeHead(200, { "content-type": contentTypes[path.extname(fileName)], "cache-control": "no-cache" });
      return response.end(content);
    } catch (error) {
      if (error.status) return jsonResponse(response, error.status, { error: error.message });
      console.error("Request failed:", error);
      return jsonResponse(response, 500, { error: "The request could not be completed." });
    }
  });
  return server;
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`SignalDesk is running on http://localhost:${PORT}`);
    console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
  });
}

module.exports = { createServer, createStore, TOOL_DEFINITIONS };
