const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createServer, createStore } = require("../server");

async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "signaldesk-"));
  const server = createServer({ store: createStore(path.join(directory, "store.json")) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  return { response, body: await response.json() };
}

test("REST creates, edits, and resolves a persisted incident", async (t) => {
  const base = await setup(t);
  const created = await postJson(`${base}/api/incidents`, {
    title: "Card payments delayed",
    severity: "major",
    summary: "Some payments are taking longer than usual.",
    components: ["payments"]
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.status, "investigating");

  const patched = await fetch(`${base}/api/incidents/${created.body.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Payment processing delays", status: "resolved" })
  });
  assert.equal(patched.status, 200);
  const updated = await postJson(`${base}/api/incidents/${created.body.id}/updates`, {
    message: "Payments are processing normally again.",
    status: "resolved"
  });
  assert.equal(updated.body.updates[0].message, "Payments are processing normally again.");

  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.incidents[0].title, "Payment processing delays");
  assert.equal(state.incidents[0].status, "resolved");
  assert.equal(state.components.find((component) => component.id === "payments").status, "operational");
});

test("MCP lists tools and creates an incident visible through the public app", async (t) => {
  const base = await setup(t);
  const listed = await postJson(`${base}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.deepEqual(listed.body.result.tools.map((tool) => tool.name), [
    "create_incident", "post_incident_update", "list_incidents", "set_component_status"
  ]);

  const created = await postJson(`${base}/mcp`, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "create_incident",
      arguments: {
        title: "API latency",
        severity: "critical",
        summary: "Requests may time out while we investigate.",
        components: ["api"]
      }
    }
  });
  assert.equal(created.body.result.isError, undefined);
  assert.match(created.body.result.content[0].text, /Incident created and published/);

  const parsedIncident = JSON.parse(created.body.result.content[0].text);
  const incidentId = parsedIncident.incident.id;
  const updated = await postJson(`${base}/mcp`, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "post_incident_update",
      arguments: { incident_id: incidentId, message: "Latency is back to normal.", status: "resolved" }
    }
  });
  assert.equal(updated.body.result.isError, undefined);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.incidents[0].title, "API latency");
  assert.equal(state.incidents[0].status, "resolved");
  assert.equal(state.components.find((component) => component.id === "api").status, "operational");
  const page = await fetch(`${base}/?view=status`);
  assert.equal(page.status, 200);
});

test("invalid incident requests are rejected with a useful error", async (t) => {
  const base = await setup(t);
  const result = await postJson(`${base}/api/incidents`, { title: "", components: [] });
  assert.equal(result.response.status, 400);
  assert.match(result.body.error, /Title is required/);

  const toolResult = await postJson(`${base}/mcp`, {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "create_incident", arguments: { title: "", components: [] } }
  });
  assert.equal(toolResult.body.result.isError, true);
});
