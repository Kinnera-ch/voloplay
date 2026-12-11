# SignalDesk

**Incident communication for small SaaS teams.** When something breaks, Claude can draft and publish a customer-facing incident through MCP. SignalDesk keeps the update live, gives a human a place to review and edit it, and serves the public status page. SignalDesk contains no AI model, AI API key, or AI-powered feature.

## Run locally

Requires Node.js 20 or newer. There are no npm dependencies.

```powershell
npm start
```

Open `http://localhost:3000` for the dashboard and `http://localhost:3000/?view=status` for the public page. Data is stored in `data/store.json`; set `DATA_FILE` to change the location. Set `PORT` if port 3000 is already in use.

## Connect Claude

Claude's remote custom connector needs a publicly reachable HTTPS deployment; `localhost` is not reachable by Claude's hosted service.

1. Deploy this Node.js app on a host with a persistent writable volume. Configure `DATA_FILE` to point to that volume (for example `/var/data/store.json`).
2. In Claude, open **Settings → Connectors → Add custom connector**.
3. Use your deployment's origin followed by `/mcp`, for example `https://your-app.example.com/mcp`.
4. Approve the connection, then try: *“Create a major incident for delayed card payments. The team is investigating and will post another update soon.”*
5. Open the public status page and the SignalDesk dashboard to verify and edit the result.

The MCP endpoint implements stateless Streamable HTTP JSON-RPC and exposes:

| Tool | What it does |
| --- | --- |
| `create_incident` | Publishes a new incident and marks affected components as degraded |
| `post_incident_update` | Posts an update and optionally advances incident status |
| `list_incidents` | Reads incident history and current component health |
| `set_component_status` | Updates a component's public health |

Tools accept structured data only. They do not call an AI service. Claude does the drafting with the customer's Claude plan; SignalDesk stores, edits, and serves the result.

## Deploy on Render

The included [`render.yaml`](./render.yaml) configures the Node web service, `/health` health check, and a persistent disk for incident data. The persistent disk requires a paid Render web-service plan; do not switch to an ephemeral filesystem for the assessment demo if you need incidents to survive restarts.

1. Put this project in a GitHub repository you control and push the files. Do not commit `data/`, `.env` files, passwords, or API tokens.
2. In Render, choose **New → Blueprint**, connect your repository, and approve the `render.yaml` settings. Keep the configured persistent disk attached.
3. Wait until the deployment is healthy, then open the Render service URL. Check `/health`, the dashboard, and `/?view=status`.
4. In Claude's custom connector settings, add the service URL with `/mcp`, for example `https://your-service.onrender.com/mcp`.
5. In Claude, create a sample incident; confirm it appears in the dashboard and public page, edit it, and resolve it. Then record the demo.

Render and GitHub require accounts controlled by you. Never paste account passwords or secret tokens into chat. If you don't have these accounts, create them yourself and follow their sign-in/authorization prompts. The deployment URL, public status page (`/?view=status`), and MCP endpoint (`/mcp`) share one origin.

## Deployment and data

The JSON-file store is designed for this single-instance demonstration. Keep one server instance and mount the persistent disk at the configured data path; multiple instances need a shared database instead. Do not use the unauthenticated demo with real customer data: add authentication and authorization in front of dashboard mutations and MCP write tools before inviting external users.

## Verify

```powershell
npm test
```

Quick MCP smoke test after starting the server:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/mcp -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Business and pitch notes

- **Customer:** small SaaS teams without a dedicated SRE or a polished public incident workflow.
- **Why SignalDesk, not just Claude?** Claude can write a clear update, but it cannot keep a canonical status page online, track an incident timeline, show component health, or give customers one dependable URL after the chat is closed.
- **Pricing hypothesis:** free public page for evaluation; **$19/month per workspace** for a branded page, incident history, and team workflow. Validate willingness to pay with design partners before treating this as proven.
- **Marginal software cost:** no per-request AI charge; one small web service and persistent storage shared across customers. Hosting is the main early variable cost; quote the actual host bill and divide by active workspaces in the video rather than inventing a unit-cost number.
- **First 100 customers:** interview 10 small SaaS operators, recruit 5 as design partners, then share a working status-page demo in founder/SaaS communities and ask incident-management consultants to refer teams. Measure activation (first incident published) and 30-day retention.
- **Year 1 / Year 3:** frame targets as hypotheses in the pitch, not results. Example: 100 paying workspaces in year one = $1,900 MRR at the proposed price; 1,000 in year three = $19,000 MRR before churn, discounts, and expenses. Explain what distribution and retention assumptions need to hold.

### Five-minute recording outline

Keep the final video below five minutes. Replace the bracketed parts with your real background and evidence—do not claim unverified achievements.

1. **Who you are (0:00–0:45):** “I'm [name], a [background]. I built SignalDesk because small teams need to communicate clearly when an outage happens.”
2. **Best work (0:45–1:15):** Show one real project and one verifiable number, customer outcome, or technical result. If you do not have a metric, say what you personally shipped and show it.
3. **Why it wins (1:15–2:15):** Explain that Claude writes; SignalDesk is the durable, editable source of truth customers can visit after the conversation ends.
4. **Demo (2:15–4:15):** In Claude, create an incident; show it appear in the dashboard and public page; edit its title/update or resolve it; refresh the public page to prove it persists. Keep a backup incident ready in case the connector is slow.
5. **The money (4:15–5:00):** State the $19/month pricing hypothesis, actual hosting cost, a concrete first-100-customer plan, and clearly labeled year-one/year-three targets.

Record only after the public deployment and Claude connector both work. Share the live app URL, MCP URL plus setup steps, and a video under five minutes as the assignment requests.
