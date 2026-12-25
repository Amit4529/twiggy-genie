# Deploy Twiggy Genie

One Docker service serves the Vite frontend, Express API, streaming chat, order events, OAuth and MCP. A separate [Neon PostgreSQL](https://neon.com/pricing) project stores data across restarts. All orders are simulated.

## Set up the database and repository

1. In the [Neon console](https://console.neon.tech/) create a free project and an empty database. Use **Connect** and turn **Connection pooling** off. Copy the direct PostgreSQL URL with its query parameters. The hostname must end in `.neon.tech` and must not contain `-pooler`. Use a role allowed to create a schema in that database. Keep the URL private.
2. Before pushing, check `git status --short` for all new files, especially `src/schema.sql`, workflows, scripts, tests and Dockerfile. Keep `.env`, `.local`, credentials, private notes and user databases out of Git. Confirm the dataset may be shared under the project terms. Push to `main` and check the **Verify Twiggy** workflow.
3. Choose **one** of the hosting options below. The first successful startup creates the `twiggy` schema and seeds 120 restaurants and 3,000 dishes. A restart preserves existing rows. Existing SQLite accounts require the optional private import before initial startup.

## Free competition demo on Northflank

The [Developer Sandbox](https://northflank.com/pricing) includes always-on service hosting and requires a valid payment method for verification. Confirm that the selected plan and resources show zero cost before creating the service. Northflank [recommends this tier for testing and hobby projects](https://northflank.com/docs/v1/application/billing/pricing-on-northflank). It carries no production uptime commitment.

1. In [Northflank](https://app.northflank.com/) select **Sandbox** and create a project. Choose **Create service → Combined service**. Link the GitHub repository `Amit4529/twiggy-genie` and select `main`. See the [service setup guide](https://northflank.com/docs/v1/application/getting-started/build-and-deploy-your-code).
2. Build from the repository root with `Dockerfile`. Use one instance and one public HTTP port, `7860`. Keep the Docker startup command. Northflank provides the HTTPS address. Use `/live` for liveness and check `/health` for database readiness.
3. Set `DATABASE_URL` and `GROQ_API_KEY` as **runtime secrets**. Use the direct Neon URL and the existing Groq key. Avoid build arguments and keep credentials out of GitHub. Enable `TRUST_PROXY=1` only when the last trusted proxy supplies the client address. Check rate limits from distinct networks.
4. Deploy and open the public `https://…code.run` address. The app accepts a single generated domain from [`NF_HOSTS`](https://northflank.com/docs/v1/application/network/expose-your-application). If the host is missing, custom or ambiguous, set `PUBLIC_ORIGIN` to the exact public HTTPS origin with no path or trailing slash and redeploy. Use this same origin for OAuth and MCP.
5. Verify the deployment below. The combined service can deploy future pushes directly from GitHub. The Hugging Face workflow is manual and unnecessary for Northflank.

## Alternative on Render Free

Choose a Docker web service on the free instance type, the same GitHub branch, Dockerfile and runtime secrets, and `/live` for the health check. The app honors `PORT` and detects `RENDER_EXTERNAL_URL`. [Render Free](https://render.com/docs/free) spins down after 15 minutes of inactivity. Open the app in advance of a demonstration.

## Optional Hugging Face deployment with a paid plan

[Hugging Face requires a paid plan to create a Docker Space](https://huggingface.co/docs/hub/main/en/spaces-overview). CPU Basic has no hourly compute fee, but the subscription requirement still applies. Static hosting cannot run Twiggy's Express backend.

1. [Create a Space](https://huggingface.co/new-space) with **Docker**, **Blank**, **CPU Basic** and **Public** visibility. Use the default app port `7860` and leave the generated Docker metadata in place.
2. In Space **Settings → Variables and secrets** set the two secrets below. The app reads its public URL from `HF_SPACE_HOST` or `SPACE_HOST` and uses secure cookies in production.

| Setting | Where | Value |
| --- | --- | --- |
| `DATABASE_URL` | Space secret | The complete direct Neon connection string |
| `GROQ_API_KEY` | Space secret | The existing Groq key for model inference. Omit it to use local matching only. |
| `TRUST_PROXY` | Space variable | `1` when the last trusted reverse proxy sets the client address. Verify per-client limits behind the live proxy. |
| `HF_SPACE_ID` | GitHub repository **Settings → Secrets and variables → Actions → Variables** | Your Hugging Face owner and Space name, e.g. `alice/twiggy-genie` |

3. In the Space’s **Settings → [Trusted Publishers](https://huggingface.co/docs/hub/trusted-publishers)** add GitHub Actions with write access to this Space. Set repository to `Amit4529/twiggy-genie`, branch to `main` and workflow filename to `space.yml`. This gives the publishing job a short-lived credential.
4. On GitHub choose **Actions → Deploy Twiggy to Hugging Face → Run workflow → main**. The manual workflow runs the checks before uploading runtime files. It preserves the Space’s Docker metadata and old files. Review obsolete files after renames. Wait for **Running** on Hugging Face before testing.

The [Space network](https://huggingface.co/docs/hub/spaces-overview#networking) restricts outgoing ports. The app automatically selects [Neon's WebSocket driver](https://neon.com/docs/serverless/serverless-driver) on port 443 inside Spaces. Elsewhere it uses `pg` over PostgreSQL TCP. The server creates and seeds the `twiggy` schema on first startup, including 120 restaurants and 3,000 dishes. Subsequent restarts keep existing data. It never uploads a local SQLite file.

## Verify the deployed app

Open your host's direct public HTTPS URL. If using Hugging Face, open the `hf.space` URL in a new tab. Use the same origin for OAuth, group invites and MCP. In PowerShell replace the example origin below with the actual one.

```powershell
$origin = 'https://your-public-host.code.run'
Invoke-RestMethod "$origin/live"
Invoke-RestMethod "$origin/health"
npm.cmd run test:mcp -- "$origin/mcp"
```

- `/live` checks the Node process without querying Neon. `/health` verifies the database and installed schema. The MCP check uses two disposable profiles, validates OAuth discovery, checks typed tools and exercises a cart preview without placing an order.
- Sign up with a fictional account. Try a spicy vegetarian search, a quantity change and a confirmation. Verify streaming, live order updates, history after restart, and a group invite in another browser. Test microphone permission and audible read-aloud on a real device. Use [assistant setup](assistants.md) for linked accounts.
- Check readiness before the walkthrough. Watch database storage, compute and Groq quotas. The public evaluation endpoint provisions sandbox users, so keep real payments and personal data out of this demo.

## Reproduce the release checks

Use Node 24.14 or later, Chrome, Docker and a clean checkout. The following commands create two isolated local PostgreSQL databases for development and testing. They are unnecessary on the host. CI uses a PostgreSQL 17 service. Never use a production database as `TEST_DATABASE_URL`.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run db:setup
npm.cmd run check
npm.cmd test
npm.cmd run eval
npm.cmd run test:ui
npm.cmd run test:audit
npm.cmd run test:deployment
```

The last check builds the production image, starts a disposable PostgreSQL service, verifies a simulated checkout, restarts the app, and checks order persistence and replay rejection. For local development `npm start` builds the UI and starts the app. `npm run db:migrate` initializes and counts the catalogue without starting the server.

## Optional private migration

For a fresh competition demo, skip this step. To retain an existing SQLite account history, stop writes, back up the source, and choose a fresh private PostgreSQL database **before** first app startup. Set `DATABASE_URL` only in a private environment. Run `npm run db:import -- .local/twiggy.sqlite` for a local destination. A hosted destination requires appending `--allow-remote-import` because the source can contain personal data and credentials. The importer opens the source read-only, copies and verifies rows in one transaction, and refuses an initialized target. Take a backup before future schema changes.

## Other Docker hosts

Use one long-running replica, set `PUBLIC_ORIGIN` to the exact HTTPS origin without a trailing slash and supply `DATABASE_URL` and optionally `GROQ_API_KEY` at runtime. The image listens on `0.0.0.0` and honors `PORT`. Allow internal IPv4 loopback to the same port. Disable buffering for `/api/chat` and `/api/events`. Keep one instance because live conversation state and rate limits reside in memory.
