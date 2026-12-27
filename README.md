# Twiggy Genie

**Order dinner in English or Hinglish, in Twiggy or from a connected AI assistant.** Both use the same Model Context Protocol (MCP) tools. Start a cart in one place, change it in another and check the total before saying yes.

[**Try Genie**](https://twiggy.amitraj.tech) · [Get a test token](#get-a-fresh-test-token) · [Run locally](#run-locally) · [Architecture](ARCHITECTURE.md) · [Evaluation](#evaluation-results) · [Bonus demos](#bonus-features-to-try) · [CI](https://github.com/Amit4529/twiggy-genie/actions/workflows/check.yml)

[![A second dosa would cost ₹544 in total. With a ₹299 limit, Genie keeps one ₹272 dosa in the cart and places no order.](docs/cart-decision.svg)](https://twiggy.amitraj.tech)

**India AI Open · Round 2** &nbsp; / &nbsp; 120 restaurants · 3,000 dishes · Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. All orders and deliveries are simulated. No payment is taken.

[424 tests passed](docs/verification.md#latest-results) · [15/15 ordering scenarios](docs/ordering-scenarios.md) · [34/40 strict sample matches](#evaluation-results) · [6 verified recoveries](docs/verification.md#unavailable-requests-and-recovery) · [0 detected violations](docs/evaluation.json)

## Try it in a minute

Open [Twiggy](https://twiggy.amitraj.tech) as a guest in Bengaluru. Start with an empty cart and paste the [first sample request](data/intents.json). The walkthrough uses the local matcher. Suggestions can vary with a model enabled.

> Order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian.

| Your turn | What to look for |
| --- | --- |
| Send the request | The local run finds **Mysore Masala Dosa (Regular)** at Sweet Corner 85. It costs ₹272, takes 18 minutes, has spice level 4/5 and lists no peanut. Expand the tool trace. |
| “Make it two” | Two would cost ₹544. “Under ₹300” leaves a ₹299 ceiling in whole rupees. Genie keeps one portion and explains why. |
| “Review cart” | Check the address, ETA and total. Choose **No** to stop, or **Yes, confirm** to place a simulated order. |
| “Where’s my order?” | The receipt and live chat show the current stage. Try “my usual” later to see a suggestion based on your history. |

[Replay the exchange in a test](tests/contract.test.js) · [Check service health](https://twiggy.amitraj.tech/health) · [Troubleshoot a slow start](docs/release.md#verify-the-deployed-app)

| 1 · Get the quote | 2 · Try doubling it | 3 · Review the cart |
| :---: | :---: | :---: |
| ![Guest asks for spicy vegetarian food and sees six tool calls and a ₹272 quote](docs/screenshots/quote.jpg) | ![Genie explains why the ₹544 edit would exceed the budget and keeps the existing portion](docs/screenshots/limit.jpg) | ![The fresh preview shows one dosa at ₹272 with Yes and No controls](docs/screenshots/review.jpg) |

These screenshots are from a local mobile browser run. [See the storefront and dish comparison](docs/verification.md#mobile-storefront) for a separate search.

**Try a harder conversation.** Start a fresh cart in Chennai, set a ₹1,800 budget and ask for two idlis. Say “Add two more” and then “Take one off”. The last preview should show **three** portions. [Follow that cart through approval, tracking and cancellation](docs/ordering-scenarios.md#follow-one-cart).

## How the pieces fit

```mermaid
flowchart TD
    Web["Twiggy web app"] -->|"/api/chat"| Genie["Genie agent"]
    Genie -->|"SDK client"| MCP["Streamable HTTP · /mcp"]
    Other["External assistant"] -->|"User bearer token"| MCP
    Web -->|"/api/tools/:name"| Actions["Commerce actions"]
    MCP --> Actions
    Actions -->|"Validate and commit"| DB[("PostgreSQL")]
    DB -->|"Read order status"| Events["Order events"]
    Events -->|"SSE · /api/events"| Web
```

Vite builds the JavaScript storefront and React 19 chat. One Node.js and Express service hosts the web app and the official MCP TypeScript SDK. PostgreSQL stores the catalogue, carts, quotes and orders. The public deployment runs on Northflank with Neon.

The optional model helps interpret a request. The server decides whether a dish fits and whether an order can go through. [See the data model, confirmation sequence and trade-offs](ARCHITECTURE.md).

## Run locally

Use **Node.js 24.14+** and **Docker with Compose**. Start Docker. If you already have the project open, start at `npm ci`.

```sh
git clone https://github.com/Amit4529/twiggy-genie.git
cd twiggy-genie
npm ci --ignore-scripts
npm run db:setup
npm run test:contract
npm start
```

Open [127.0.0.1:4310](http://127.0.0.1:4310). On Windows, use `npm.cmd` if PowerShell blocks `npm.ps1`.

- `db:setup` generates credentials in the ignored `.env` and starts PostgreSQL 17 at `127.0.0.1:55437`. Keep that file with its Docker volume. To pause the database, run `docker compose stop db`. Run `npm run db:setup` again to resume.
- `test:contract` starts a disposable server and checks all eight required tools, a shared chat and MCP cart, rejected additions and a two-step checkout. `npm start` builds the web app, applies migrations and seeds the catalogue.
- [`.env.example`](.env.example) lists the settings. A custom setup needs `DATABASE_URL` and a **different, disposable** `TEST_DATABASE_URL`. Leave `GROQ_API_KEY` blank for local matching. [Deployment guide](docs/release.md)

### Test logins

| Access | How to start |
| --- | --- |
| Guest | Open a private window. No login is required to order, track or cancel. |
| Member | Choose **Sign in → Create account**. Use a unique fictional address such as `review-827416@example.invalid` and a new password of 10–128 characters. Sign out and back in to verify saved carts and history. |
| Evaluation user | Request a one-hour bearer token below. Every request creates a separate user with an empty cart. |

## Connect over MCP

Use **Streamable HTTP** at `https://twiggy.amitraj.tech/mcp` or `http://127.0.0.1:4310/mcp`. Send `Authorization: Bearer <token>` with each request. With dependencies installed, this check exercises public discovery and two independent accounts. It stops at preview.

```sh
npm run test:mcp -- https://twiggy.amitraj.tech/mcp
```

### Get a fresh test token

`POST /api/eval/token` accepts a JSON profile and returns `{"token":"…"}`. Use `veg`, `jain`, `eggetarian` or `nonveg`. Budgets are in rupees. Keep the **same token** for the entire flow. The shell example uses `curl`, `jq` and Node.js.

```sh
base=https://twiggy.amitraj.tech
token=$(curl -fsS "$base/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -er '.token')
npx --yes --package=@modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli \
  "$base/mcp" --transport http --header "Authorization: Bearer $token" --method tools/list
npx --yes --package=@modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli \
  "$base/mcp" --transport http --header "Authorization: Bearer $token" \
  --method tools/call --tool-name get_menu --tool-arg restaurant_id=R085
```

Expect **11 tools** for this evaluation user. Look for `D2114` in the menu response. Both calls are read-only.

<details>
<summary>PowerShell with MCP Inspector</summary>

```powershell
$base = 'https://twiggy.amitraj.tech'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body).token
npx.cmd --yes --package=@modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $token" --method tools/list
npx.cmd --yes --package=@modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $token" --method tools/call --tool-name get_menu --tool-arg restaurant_id=R085
```

</details>

### Required tools

The IDs below come from the Bengaluru example. In a new session, use the IDs returned by the tools. [Tool definitions](src/mcp/tools.js) · [Input and output schemas](src/mcp/types.js)

| Tool | Example arguments | Expected behavior |
| --- | --- | --- |
| `search_restaurants` | `{"min_spice":4,"max_total":299,"max_eta_minutes":30,"veg":true}` | Filters apply to the same dish. Use `portions` for a group and `max_price` for a unit price. |
| `get_menu` | `{"restaurant_id":"R085"}` | Check the listing, price, dietary labels and ETA. |
| `add_to_cart` | `{"dish_id":"D2114","quantity":1,"guard":{"max_total":299}}` | Validate the whole cart and keep the narrower limit. |
| `view_cart` | `{}` | Read items, total and revision. |
| `preview_order` | `{}` | Show the address, items, total and ETA. Keep `confirmation_id` private. |
| `place_order` | `{"confirmation_id":"<latest ID>"}` | Wait for an explicit yes. Use the returned `order_id` only after placement succeeds. |
| `track_order` | `{"order_id":"<order UUID>"}` | Read the current stage for this diner. |
| `cancel_order` | `{"order_id":"<order UUID>"}` | Cancel while `PLACED` or `ACCEPTED`. |

**Why the server owns confirmation.** A friend could add a dish while you’re reading the total. The [checkout transaction](src/checkout.js) checks the owner, cart revision, five-minute expiry and quote again. A changed or spent preview fails. Above ₹2,000 the first yes returns `requires_second_confirmation` and a fresh ID. Show the total again and wait for a second yes.

Evaluation tokens also expose `edit_cart`, `list_orders` and `manage_budget`. A budget change has separate consent. To share your own cart, use [Connect AI assistants](https://twiggy.amitraj.tech/#assistants). New linked order clients also send `confirmed_total` and `user_confirmation` for in-chat approval. [OAuth, personal tokens and client setup](docs/assistants.md)

## Evaluation results

`npm run eval` sends all [40 supplied requests](data/intents.json) through HTTP, Genie, MCP and PostgreSQL. It uses local matching without a model key. Each case gets a new diner. The runner checks the cart before consent and compares the stored receipt with the approved preview.

| Metric | [Saved run](docs/evaluation.json) |
| --- | ---: |
| Strict task success | **34/40 · 85%** |
| Verified recoveries, counted separately | 6 |
| Detected constraint violations | **0** |
| Mean agent tool calls per task | 3.98 |
| Local latency per task, mean / p95 | 93.75 ms / 208 ms |
| Model API cost for these 40 tasks | US$0 |

The 34 passes include **17 confirmed orders, 11 refusals and 6 clarifying questions**. The six misses cover unavailable biryani or dessert listings and one mismatched restaurant name. In each case Genie left the cart alone and offered a way forward. [Read all six cases](docs/verification.md#unavailable-requests-and-recovery).

**15 additional ordering scenarios · 8 passed before, 15 after.** In one failure, “less than half an hour” sent Genie looking for a dish called “half hour”. [The parser](src/agent/language.js) now resolves the duration before it looks for food, so the strict deadline is 29 minutes. An independent MCP client checks what actually changed in the cart. [See the before-and-after results](docs/ordering-scenarios.md) or run `npm run test:scenarios`. These are project tests. The organiser’s hidden tasks remain unknown.

Separate controls exercised eight injected restaurant descriptions and a ₹2,770 checkout. A [previous Groq run](docs/live-conversations.json) passed 42 turns across 12 conversations with 13 provider calls.

**One failure we caught.** The first client rejected a menu because a dish had a spice level of zero. The field description started at one. The [catalogue](docs/catalogue.md) contained 430 zero-spice dishes. Search and output validation now accept 0–5, and the audit opens all 120 menus.

<details>
<summary>Timing, reproducibility and test commands</summary>

[The runner](scripts/evaluate.js) times the initial chat request and any confirmation turns, including the final order check. It excludes setup, initial inspection, recovery checks and UI pacing. The 95th percentile uses the nearest rank. Local timing varies by machine. To refresh the evidence, run `npm run eval -- --save` and update the table above.

| Command | What it covers |
| --- | --- |
| `npm run check` | TypeScript and formatting |
| `npm run test:scenarios` | 15 conversations across six cities, with a separate MCP client checking cart and order state |
| `npm test` | PostgreSQL, authentication, catalogue, dialogue, MCP and checkout |
| `npm run test:ui` | Desktop and mobile workflows, shared carts, sign-in, assistants and OAuth |
| `npm run test:audit` | Documentation links, eight widths, all 120 menus, speech fixtures and live order updates |
| `npm run test:deployment` | Docker build, persistence, restart and replay checks |
| `npm run test:groq` and `npm run eval:live` | Optional live model checks that use account quota |

Browser suites use Chrome. Deployment checks require Docker. See the [verification log](docs/verification.md) for scope and limitations.

</details>

## Feature status

| Requirement | Working path | Evidence |
| --- | --- | --- |
| M1 · Accounts | Signup, login, address, four diets, allergens, budget and per-user carts and orders | [Accounts](tests/accounts.test.js) · [Storage](tests/persistence.test.js) |
| M2 · Commerce | Cuisine, diet, price, rating, prep plus travel, closed kitchens and timed delivery stages | [Search](tests/catalog.test.js) · [Orders](tests/checkout.test.js) |
| M3 · MCP | Per-user authentication, typed tools and single-use previews | [Round trip](tests/contract.test.js) · [OAuth](tests/oauth.test.js) |
| M4 · Genie | Follow-up edits, one question for ambiguity and a visible decision before checkout | [15 scenarios](tests/scenarios.test.js) · [Follow-ups](tests/follow-up-edits.test.js) |
| M5 · Guardrails | Diet and allergen checks, order limits, repeat approval and untrusted descriptions excluded at import | [Safety](tests/order-safety.test.js) · [Injection](tests/injection.test.js) |
| M6 · Evals | 40 end-to-end samples with per-case tool names, item IDs, latency and failures | [Runner](scripts/evaluate.js) · [Report](docs/evaluation.json) |
| G1–G3 | Streaming chat with tool traces, “my usual” from order history and live tracking over SSE | [Chat](web/chat.js) · [Memory](src/agent/context.js) · [Events](web/events.js) |

### Bonus features to try

- **Hinglish.** In Bengaluru with a ₹1,000 budget, try “bhai ek dosa mangwa de” and “ek aur add kar de”. Say “haan” only after checking the preview.
- **Voice.** On HTTPS or localhost, allow microphone access and enable **Read aloud**. Support varies by browser. Automated tests use speech fixtures.
- **Group orders.** Add a dish and share the cart invitation with another browser profile. Friends can add from the same kitchen for one hour. Only the host can check out.
- **Meal suggestions.** Choose **Dinner picks** in the evening. The suggestion changes with the time in India. There is no weather dependency.

## AI usage log

| Area | Use and verification |
| --- | --- |
| Development | OpenAI Codex assisted with design, implementation, debugging, tests and documentation. That included the quantity parser, model instructions, the 15 ordering scenarios, startup retries and this walkthrough. Reports of wrong dishes, stale counts and cross-account history became [regression checks](docs/verification.md). |
| Runtime | Groq can run `openai/gpt-oss-120b` for structured interpretation. [Zod validation](src/agent/provider.ts) checks the proposal. Server code owns pricing, policy and consent. Local matching covers direct commands and provider failures. |
| Artwork | Generated food illustrations are shared by some dish variants. The catalogue supplies the names, prices and labels. The cart diagram uses the amounts from the [replay](tests/contract.test.js). |

**Limits.** Menu labels cannot establish kitchen cross-contact. Free-form phrasing can fail. Optional provider requests may include message text and a small menu summary. Pending chat decisions live in one process. [Design choices and next steps](ARCHITECTURE.md#trade-offs-and-next-steps)
