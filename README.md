# Twiggy Genie

[**Try the live app**](https://p01--twiggy-genie--yhdvk9yf742k.code.run) · [Connect an assistant](docs/assistants.md) · [Architecture](ARCHITECTURE.md) · [Test evidence](docs/verification.md) · [CI](https://github.com/Amit4529/twiggy-genie/actions/workflows/check.yml)

Ask for dinner in plain English or Hinglish, pick a dish and check the total before saying yes. Genie and external assistants use the same Model Context Protocol (MCP) tools. A change made by a linked assistant shows up in your Twiggy cart.

**120 restaurants · 3,000 dishes · 6 cities**

Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. All orders are simulated. No payments or real deliveries take place.

| Ask for a dish | Compare prices and ETAs | Review before ordering |
| :---: | :---: | :---: |
| ![A guest asks for dosa under ₹350 in Bengaluru](docs/screenshots/home.jpg) | ![Genie shows three dosas with prices, allergens and spice levels](docs/screenshots/picks.jpg) | ![A ₹272 preview with an 18-minute estimate and a choice to confirm or decline](docs/screenshots/preview.jpg) |

## Try it in a minute

1. Open [Twiggy](https://p01--twiggy-genie--yhdvk9yf742k.code.run) in a private window. Stay in Bengaluru and type **“Show me dosa under ₹350”**. Expand the tool trace to see what Genie called.
2. Pick the first dish. In the session above it cost ₹272. Try **“make it two”**. Two cost ₹544, which exceeds the requested limit of ₹349. Genie explains the difference and keeps one portion in the cart.
3. Ask **“review cart”**. Select **No** to stop, or **Yes, confirm** to simulate checkout. Ask **“where’s my order?”** to see the stage and estimated arrival. Live updates appear in the chat.
4. After delivery, ask **“my usual”**. Genie checks the current menu and your preferences before suggesting a previous order.

**One detail that took a few tries.** With ₹395 already in a Delhi cart, a vegetarian diner asked for something spicy within a ₹500 budget. The first implementation looked only at the remaining ₹105 in that kitchen. Genie now checks what a separate order could buy, shows the trade-off and asks before replacing the cart. Approving a replacement still leaves checkout up to the diner. [Replay this case](tests/recommendations.test.js).

### Test logins

| Access | How to start | What you can check |
| --- | --- | --- |
| Guest | Open the app in a fresh browser session. No credentials required. | Browse menus, use Genie, preview, place and track a simulated order. |
| Member | Choose **Sign in → Create account**. Use a fictional email such as `review-827416@example.invalid` with your own random digits and a new test password of 10–128 characters. Sign out and sign in with the same pair. | Saved restaurants, carts by city, private history and assistant connections. |
| Evaluation user | Call `POST /api/eval/token` as shown below. | An isolated profile, empty cart and one-hour bearer token. |

Each reviewer gets their own data. At signup you can opt in to copy your current guest cart and saved restaurants. Guest orders and conversations stay separate. Use fictional addresses and avoid sharing credentials.

## Run locally

Install Node.js 24.14+ and Docker with Compose. Start Docker, then run the following in a new checkout.

```sh
git clone https://github.com/Amit4529/twiggy-genie.git
cd twiggy-genie
npm ci --ignore-scripts
npm run db:setup
npm start
```

Open [127.0.0.1:4310](http://127.0.0.1:4310). On Windows PowerShell, `npm.cmd` works if your execution policy blocks `npm.ps1`.

- `db:setup` generates private credentials in the ignored `.env` and starts PostgreSQL 17 on `127.0.0.1:55437`. It creates separate application and test databases. Keep that file with the Docker volume.
- `npm start` builds the UI, applies migrations and seeds the catalogue on first use. A local run needs no cloud key. Run `docker compose stop db` when finished and `npm run db:setup` to start it again.
- [`.env.example`](.env.example) documents configuration. For your own PostgreSQL instance set `DATABASE_URL` and a separate disposable `TEST_DATABASE_URL` instead of running `db:setup`. Never run evaluations against production data.
- To enable optional language interpretation, add `GROQ_API_KEY` to your local `.env`. On the host use runtime secrets. See [deployment and PostgreSQL setup](docs/release.md).

## Connect over MCP

| Setting | Value |
| --- | --- |
| Transport | Streamable HTTP |
| Public endpoint | `https://p01--twiggy-genie--yhdvk9yf742k.code.run/mcp` |
| Local endpoint | `http://127.0.0.1:4310/mcp` |
| Authentication | `Authorization: Bearer <token>` on every MCP request |

### Get a fresh test token

Each request creates a new evaluation user. Keep the token for the entire test, including preview and confirmation. Use `veg`, `jain`, `eggetarian` or `nonveg` for `diet`. All prices and budgets are in INR.

```http
POST /api/eval/token
Content-Type: application/json

{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

The response is `{"token":"…"}`. This PowerShell example keeps the token in memory, lists tools and opens a menu using MCP Inspector. Switch `$base` to `http://127.0.0.1:4310` for local testing.

```powershell
$base = 'https://p01--twiggy-genie--yhdvk9yf742k.code.run'
$profile = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 }
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body ($profile | ConvertTo-Json)
$token = $session.token
npx.cmd --yes --package=@modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $token" --method tools/list
npx.cmd --yes --package=@modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $token" --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
```

<details>
<summary>macOS or Linux with curl and jq</summary>

```sh
base='https://p01--twiggy-genie--yhdvk9yf742k.code.run'
token=$(curl -fsS "$base/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -er '.token')
npx --yes --package=@modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $token" --method tools/list
```

</details>

### Required tools

The examples use the evaluation profile above. Each tool has [typed input and output schemas](src/mcp/tools.js). Use IDs returned by the service. The table describes individual calls, and each checkout decision requires a separate user response.

| Tool | Example input | What to check |
| --- | --- | --- |
| `search_restaurants` | `{"query":"dosa","veg":true,"max_price":350,"max_eta_minutes":35}` | Offers match the same dish. `max_total` and `portions` check the full order. |
| `get_menu` | `{"restaurant_id":"R001"}` | See eligible dishes, prices, spice levels, listed allergens and ETA. |
| `add_to_cart` | `{"dish_id":"D0001","quantity":1}` | The cart belongs to one diner and one restaurant. |
| `view_cart` | `{}` | Check items, total and current revision. |
| `preview_order` | `{}` | Show the items, total, address and ETA. Keep the returned `confirmation_id` private. |
| `place_order` | `{"confirmation_id":"<latest ID>"}` | Only after an explicit yes. A successful placement returns an `order_id`. |
| `track_order` | `{"order_id":"<your order UUID>"}` | Read the current stage for that order. |
| `cancel_order` | `{"order_id":"<your order UUID>"}` | Cancellation is available while placed or accepted. |

Three additional tools support `edit_cart`, `list_orders` and `manage_budget`. A saved budget increase has its own approval flow. See the [full contract](src/mcp/types.js).

**Why the ID lives in code.** A diner can change the cart in a second tab while the assistant is waiting. The server checks ownership, the five-minute expiry, cart revision and quoted details in a PostgreSQL transaction. A replaced or spent preview cannot place an order. Above ₹2,000, the first yes returns a new ID and `requires_second_confirmation`. Ask again before using it.

**To use your own account**, sign in and open [Connect AI assistants](https://p01--twiggy-genie--yhdvk9yf742k.code.run/#assistants). Use OAuth or a revocable token. Select **Read and order** for checkout. New order connections also send the exact `confirmed_total` and `user_confirmation` after collecting each yes in chat. Linked apps cannot change your saved budget. [Setup for ChatGPT, Claude, Cursor and Inspector](docs/assistants.md).

## Feature status

| Area | Implemented behavior | Evidence |
| --- | --- | --- |
| M1 · Accounts | Login, delivery address, four diets, allergens, default budget and separate user histories | [Persistence tests](tests/persistence.test.js) |
| M2 · Commerce | Search by cuisine, diet, price, rating and ETA. Closed kitchens cannot accept orders. ETA combines prep and distance-based travel. | [Catalogue tests](tests/catalog.test.js) · [Checkout tests](tests/checkout.test.js) |
| M3 · MCP | Authenticated Streamable HTTP, scoped tools, typed responses and single-use confirmations | [MCP tests](tests/mcp.test.js) · [OAuth tests](tests/oauth.test.js) |
| M4 · Genie | Multi-turn edits, questions for ambiguity, live cart, alternatives and explicit confirmation | [Dialogue tests](tests/dialogue.test.js) · [Follow-ups](tests/conversation-flow.test.js) |
| M5 · Guardrails | Server-side diet, allergen and budget checks, second approval for large orders and exclusion of untrusted restaurant descriptions | [Order safety](tests/order-safety.test.js) · [Injection checks](tests/injection.test.js) |
| M6 · Evaluation | All 40 supplied intents run through HTTP, Genie, MCP and isolated PostgreSQL profiles | [Runner](scripts/evaluate.js) · [Saved results](docs/evaluation.json) |
| G1–G3 | Streamed replies, visible tool calls, order-based preferences and live chat tracking over server-sent events | [Browser audit](scripts/audit-browser.js) |

**How Genie decides when to ask.** With an empty cart, “make it two” needs a question. With one selected dish, Genie can reprice two portions and show a new preview. When a swap needs another restaurant, it asks before replacing the cart. You can try “add spicy paneer”, “swap the paneer for something less spicy” and “make it two” with a vegetarian Bengaluru profile and ₹1,500 budget.

**Order progress** runs from `PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`. The simulator advances every 15 seconds by default, independently of the realistic menu ETA. An order reaches the final stage in about a minute.

### Bonus features to try

- **Voice in and out** · Use the mic on HTTPS or localhost and select **Read aloud**. Browser support and permission are required. Automated tests use speech fixtures.
- **Hinglish** · With a ₹1,000 Bengaluru budget, try “bhai ek dosa mangwa de”, “ek aur add kar de” and “haan” after reviewing the total.
- **Group ordering** · Add a dish, create an invitation from the cart and open it in another browser profile. Friends can add items from the same kitchen for one hour. Only the host can confirm.
- **Time-based suggestions** · The menu offers breakfast, lunch, evening snacks or dinner using India time. This implements the time-of-day option in the brief.

## Evaluation results

The [40 prompts](data/intents.json) came with the brief. The [evaluation runner](scripts/evaluate.js) checks the resulting cart and order history as well as the response. It uses the deterministic parser so a fresh checkout can reproduce the run without an API key.

| Metric from the [saved run](docs/evaluation.json) | Result |
| --- | ---: |
| Strict task success | **34 / 40 (85%)** |
| Verified recoveries, counted separately | 6 |
| Detected constraint violations | 0 |
| Mean agent tool calls per task | 3.98 |
| Mean local latency per task | 119.63 ms |
| Model API cost for this run | US$0 |

Timing includes the initial request, agent tool calls and, for previews, confirmation turns and the final order check. Setup, initial cart inspection, recovery checks and UI pacing are excluded. Latency varies across machines. The organizer’s 15 hidden tasks are outside this report.

**Where six requests fell short.** Pune had no paneer biryani for the office order. Delhi and Pune had no chicken biryani for two other requests. Mumbai and Hyderabad had no dessert menus. The sixth request named Spice House 7, while `R007` is Dosa Junction 7. In each case the runner verified the catalogue gap, an unchanged cart and eligible choices after a follow-up. Those cases remain failures on the strict measure. [Inspect the six cases](docs/verification.md#unavailable-requests-and-recovery).

Separate controls tested all eight injected restaurant descriptions and two approvals for a ₹2,770 order. A [saved live Groq run](docs/live-conversations.json) passed **42 turns across 12 conversations**, with 13 model requests and 10,835 reported tokens. That run uses a different set of scenarios and consumes provider quota.

### What we tested

[GitHub Actions](https://github.com/Amit4529/twiggy-genie/actions/workflows/check.yml) runs the offline checks on pushes and pull requests. The [verification notes](docs/verification.md) cover the 10 frontend cases, [23 backend findings](docs/backend-audit.md), database restarts, approval races, account isolation and known limits.

<details>
<summary>Reproduce the checks, from 397 automated tests to the deployed MCP endpoint</summary>

| Command | Coverage |
| --- | --- |
| `npm run check` | TypeScript and formatting |
| `npm test` | 397 automated tests, including real PostgreSQL transactions and MCP calls |
| `npm run eval` | All supplied intents, recovery evidence, injection and high-value controls |
| `npm run test:ui` | Chrome desktop and mobile flows, sign-in, shared carts, chat, permissions and OAuth |
| `npm run test:audit` | Documentation links, eight viewport widths, all 120 menus, voice fixtures and delivery events |
| `npm run test:deployment` | Docker build, fresh database, secure cookies, checkout, restart and replay rejection |
| `npm run test:assistants` | The assistant connection portion of the browser suite |
| `npm run test:mcp -- https://p01--twiggy-genie--yhdvk9yf742k.code.run/mcp` | Public discovery, two isolated test profiles and a preview without placing an order |
| `npm run test:groq` and `npm run eval:live` | Optional single request and paced live conversation suite using your Groq quota |

Use the local database setup above, install Chrome for browser runs and leave Docker running for deployment tests. `node scripts/evaluate.js --save` replaces the saved offline report.

</details>

## Architecture and AI usage log

The storefront uses JavaScript modules with React 19 and TypeScript for the conversation and receipts. Vite builds the client. A Node.js and Express service hosts the web app, commerce API and official MCP TypeScript SDK on Northflank. Neon PostgreSQL stores the catalogue, accounts, drafts, messages and orders. [Architecture, data model and trade-offs](ARCHITECTURE.md).

| Where AI was used | What it contributed | How the work was checked |
| --- | --- | --- |
| Development | OpenAI Codex helped plan, write and revise frontend, backend, database, MCP, tests and documentation. Manual walkthroughs flagged wrong dishes, cross-account history and generic status replies. | Those examples became regression cases. Tests check stored data, visible UI and tool results. |
| Genie at runtime | Groq serves `openai/gpt-oss-120b` for optional structured language interpretation. The server validates the result with Zod and calls the tools. | Menu facts come from PostgreSQL. Local matching handles direct commands and provider failures. Consent and checkout stay in application code. |
| Visuals | AI-generated food illustrations represent cuisines and dishes. Some variants share an image. | Item names, prices, dietary flags and spice levels come from the supplied catalogue. |

**One failure that shaped the design.** The first client run rejected a menu because a dish had spice level zero. The field description said 1–5, yet 430 supplied dishes had a zero. The search and response schemas now cover 0–5, and the browser audit opens every menu. [Catalogue notes](docs/catalogue.md).

**Limits and next step.** Allergen checks depend on supplied labels. The dataset has no cross-contact or sweetness measurements. Optional model inference can send message text and selected menu context to Groq. Leave the key blank for local matching. I’d next move pending conversation decisions out of process memory so multiple service instances could share them safely.
