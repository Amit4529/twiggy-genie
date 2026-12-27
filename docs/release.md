# Running and deploying Twiggy Genie

[Live demo](https://twiggy.amitraj.tech) · [Readiness](https://twiggy.amitraj.tech/health) · [Local setup](../README.md#run-locally) · [Connect a client](assistants.md)

One Northflank service serves the Vite build, Express API, chat stream, order events, OAuth and MCP. Neon PostgreSQL holds persistent state. Keep one application replica while pending conversations and rate limits live in process memory.

## Reproduce the release checks

Start Docker and install Node.js 24.14+ and Chrome. From a clean checkout in PowerShell, run these commands in order. On macOS or Linux, replace `npm.cmd` with `npm`.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run db:setup
npm.cmd run check
npm.cmd run test:contract
npm.cmd run test:scenarios
npm.cmd test
npm.cmd run eval
npm.cmd run test:ui
npm.cmd run test:audit
npm.cmd run test:deployment
```

The [local database setup](../scripts/setup-db.js) generates separate application and test credentials. Keep the generated `.env` with your Docker volume. The tests use disposable schemas in the test database. [CI](../.github/workflows/check.yml) supplies a PostgreSQL 17 service directly.

For a custom PostgreSQL installation, choose two separate databases with schema creation rights, set `DATABASE_URL` and `TEST_DATABASE_URL` and skip `db:setup`. Never point tests at a live database. `npm run db:migrate` initializes and counts the catalogue without starting the server.

The Docker test builds the production image, starts an isolated PostgreSQL container, checks the compiled app and MCP checkout, restarts the service and checks persistence and replay rejection. The image contains the menus and restaurants. The sample intents stay in the repository for the evaluation runner.

## Deploy on Northflank

1. Create an empty PostgreSQL database. In the [Neon console](https://console.neon.tech/) open **Connect**, turn off connection pooling and copy the direct URL including its query parameters. Use a role with schema creation rights. A host containing `-pooler` is rejected.
2. Create a combined service for the repository and branch `main`. Use [Dockerfile](../Dockerfile) with the repository root as build context, the default start command and one public **HTTP** port at `7860`. The image runs as the `node` user.
3. Add runtime settings on the host. Keep credentials out of build arguments, GitHub, browser JavaScript and screenshots.
4. Use `/live` for liveness and `/health` for a database readiness check. The first startup seeds 120 restaurants and 3,000 dishes under schema `twiggy`. A later startup applies pending schema migrations and preserves existing rows.
5. Verify the public URL and the [GitHub workflow](https://github.com/Amit4529/twiggy-genie/actions/workflows/check.yml) separately. Northflank watches `main` directly, so a push can trigger a build before GitHub Actions finishes.

| Setting | How it is used |
| --- | --- |
| `DATABASE_URL` | Required runtime secret. The direct Neon connection uses TLS with certificate verification. |
| `GROQ_API_KEY` | Optional server secret. Omit for local language matching. |
| `PUBLIC_ORIGIN` | Exact HTTPS origin without a trailing slash. One generated `NF_HOSTS` domain is detected automatically. Set this explicitly for a custom domain or multiple domains. The live service uses `PUBLIC_ORIGIN=https://twiggy.amitraj.tech`. |
| `TRUST_PROXY` | Use `1` only behind a trusted proxy that supplies the client address. Check rate limits from distinct networks. |
| `MCP_REDIRECT_URIS` | Additional trusted HTTPS callbacks. See the [assistant guide](assistants.md). |

Allow the service to connect to its own HTTP port via IPv4 loopback. Forward the Authorization header, OAuth and discovery routes. Disable proxy buffering for `/api/chat` and `/api/events`. See [environment examples](../.env.example) for local defaults.

## Verify the deployed app

```powershell
$origin = 'https://twiggy.amitraj.tech'
Invoke-RestMethod "$origin/live" -Headers @{ Origin = $origin }
Invoke-RestMethod "$origin/health"
npm.cmd run test:mcp -- "$origin/mcp"
```

- `/live` checks the process. `/health` checks PostgreSQL and the installed schema. Both should return `{"ok":true}`. The `Origin` header also checks that the app accepts browser requests from the public site. If it returns 403, check `PUBLIC_ORIGIN` and the most recent deployment.
- The public MCP check creates two independent evaluation users and previews a cart. It places no order.
- Use `/live` for frequent process checks. A `/health` request also queries PostgreSQL. Choose its interval with the database compute budget in mind. After a release, compare the JavaScript asset name on the public homepage with the build and replay an updated conversation to confirm the new code is serving traffic.
- Try the [guest walkthrough](../README.md#try-it-in-a-minute) in a private window. For group ordering, open an invitation in a second browser profile. Verify a spoken request and read-aloud on a device with a microphone and speaker.
- Keep the same working public URL available through **31 January 2027**. Check service health, PostgreSQL storage, compute and provider quotas. Keep personal data and payments out of this simulation.

### If a guest session stalls

1. Record the time and failing path. Compare `/live` with `/health`. If only readiness fails, check database availability and migration logs. If both fail, check the running service and its deployment logs.
2. If discovery returns HTTP 503, check the host logs for `/.well-known/oauth-authorization-server`. Repeat the public MCP check once the host recovers. Keep the first result when reporting reliability.
3. Open a new private window and try the current meal suggestion. Look for dish names, prices, ETAs and a tool trace. The cart should remain empty. A healthy status endpoint alone cannot confirm that chat works.
4. The web app retries selected reads once. Use **Retry loading** if a session fails. If the connection drops after checkout, check order history before trying again.

## Optional migration and other hosts

**Existing SQLite data.** Only for installations predating the PostgreSQL migration, stop writes and back up the source. Before first app startup, choose a fresh private PostgreSQL target. Run `npm run db:import -- .local/twiggy.sqlite` for a local destination. The importer reads the source without changing it and checks the copied rows in a transaction. A remote target requires `--allow-remote-import` because the source can contain personal records and credentials. An initialized target is rejected.

**Other Docker hosts.** The app honors `PORT`, detects `RENDER_EXTERNAL_URL` and otherwise accepts `PUBLIC_ORIGIN`. On Docker Spaces, `HF_SPACE_HOST` or `SPACE_HOST` selects the Neon WebSocket driver on port 443. The [manual Spaces workflow](../.github/workflows/space.yml) uses the `HF_SPACE_ID` repository variable and a trusted publisher for the repo, branch and workflow. It is independent of the Northflank release.
