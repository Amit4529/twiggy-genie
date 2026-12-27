# How Twiggy Genie places an order

[Try Genie](https://twiggy.amitraj.tech) · [Run locally](README.md#run-locally) · [MCP contract](README.md#required-tools) · [Verification](docs/verification.md) · [Deployment](docs/release.md)

**A diner can start in chat, change the cart on the web and confirm from a linked assistant.** The hard part is making sure the order still matches what the diner saw. One commerce service owns that decision for all three paths.

## System diagram

```mermaid
flowchart TD
    Web["Twiggy web app"]
    Client["External MCP client"]
    subgraph App["One Node.js process · Express"]
        Chat["POST /api/chat"]
        Agent["Genie agent"]
        MCP["POST /mcp · MCP SDK"]
        HTTP["POST /api/tools/:name"]
        Commerce["Typed commerce actions"]
        Events["GET /api/events · SSE"]
        Chat --> Agent
        Agent -->|"MCP client"| MCP
        MCP -->|"User and scope"| Commerce
        HTTP -->|"Session owner"| Commerce
    end
    Web -->|"Chat"| Chat
    Web -->|"Menu and cart"| HTTP
    Client -->|"Bearer token"| MCP
    Agent -.->|"Optional"| Model["Groq"]
    Commerce -->|"Transactions"| Store[("PostgreSQL")]
    Store -->|"Read status"| Events
    Events -->|"Push updates"| Web
```

Vite builds the storefront and React conversation view. [Express](src/http/app.js) serves the build, API and streams from one origin. The deployed configuration uses Northflank and Neon PostgreSQL. A local run uses PostgreSQL 17 and needs no hosted model.

| Entry point | What happens |
| --- | --- |
| [Web chat](src/http/chat.js) | Genie opens an [SDK client](src/mcp/client.js) against the process’s own `/mcp` port. Newline-delimited JSON carries progress, tool names, text chunks and the final result. |
| [External assistants](src/mcp/server.js) | Streamable HTTP uses a bearer credential on every request. Tool discovery reflects the caller’s permissions. The server validates typed input and returns text plus structured content. |
| [Storefront](src/http/routes.js) | Direct actions validate the same input schemas and call the same [commerce functions](src/commerce.js). Cart edits from linked clients and group participants reach the host through server-sent events. |

## Follow one order

The first [supplied intent](data/intents.json) asks for spicy vegetarian food under ₹300 within 30 minutes, excluding peanuts. A fresh Bengaluru profile starts at the city centre. In the [recorded run](docs/evaluation.json), six calls prepare a quote.

| Call | Decision |
| --- | --- |
| 1 · `view_cart` | Start from the current cart and its revision. |
| 2 · `search_restaurants` | Match all constraints on one dish. Whole-rupee prices turn “under ₹300” into a ₹299 cap. Spicy means level 4 or 5. |
| 3 · `get_menu` | Check `D2114` at `R085`. The Mysore Masala Dosa has spice level 4, a vegetarian label and no listed peanut. |
| 4 · `add_to_cart` | Recheck price, restrictions, quantity and kitchen before writing. One portion costs ₹272. |
| 5 · `view_cart` | Read back the current lines, revision and subtotal. |
| 6 · `preview_order` | Show the ₹272 total, address and 18-minute ETA. Wait for the diner. |

The evaluation sends an explicit “yes” before call seven, `place_order`. [The interactive replay](tests/contract.test.js) adds a detour. “Make it two” would cost ₹544. The cart stays at one portion, and “review cart” gets a new preview.

**ETA calculation.** [Travel time](src/geo.js) is the great-circle distance in kilometres divided by 24 km/h, converted to minutes and rounded up. At 2.37 km, travel takes 6 minutes. Add 12 minutes of preparation for **18 minutes**. Dishes from the same kitchen cook concurrently, so the slowest dish sets the cart ETA. Prices are integer rupees with no extra fees.

## Why checkout is enforced in code

The diner may still be reading the quote when a friend edits the cart. [Preview](src/checkout.js) writes one current record per owner with a random `confirmation_id`, cart revision, snapshot and five-minute expiry. A new preview replaces the old one.

```mermaid
sequenceDiagram
    actor D as Diner
    participant A as Genie or client
    participant C as Commerce via MCP
    participant P as PostgreSQL
    A->>C: preview_order
    C->>P: Save quote at current revision
    C-->>A: Items, total, ETA, ID and expiry
    A-->>D: Show quote and address
    D->>A: Yes
    A->>C: place_order with current ID
    C->>P: Lock and recheck cart and quote
    alt Missing, stale, changed or expired
        C-->>A: Refuse and request a fresh preview
    else Valid total above ₹2,000
        C->>P: Rotate ID and keep original expiry
        C-->>A: Ask again, no order yet
        A-->>D: Show the total again
        D->>A: Second yes
        A->>C: place_order with new ID
        C->>P: Revalidate and commit once if still valid
        C-->>A: Receipt or rejection
    else Valid total up to ₹2,000
        C->>P: Commit once and clear the cart
        C-->>A: Receipt and order ID
    end
```

[Commerce](src/commerce.js) locks the user row inside a database transaction. [Catalogue reads](src/catalog.js) take shared locks on the quoted dishes and restaurants. Checkout verifies the owner, ID, expiry, revision, availability, policy and snapshot, including the address. A successful transaction inserts one order, clears the cart, retires the preview and closes the invitation. Competing approvals cannot both succeed.

**Three different identifiers protect different actions.**

| Identifier | Purpose |
| --- | --- |
| Session or bearer token | Identifies the owner. The server derives this from the credential, never from a tool argument. |
| `reviewId` in Genie | Identifies the question visible in the current chat tab. [The browser](web/chat.js) retires a hidden or stale question. Chat keeps the MCP confirmation ID on the server. |
| `confirmation_id` in MCP | Authorizes one attempt against a particular current quote. The first approval above ₹2,000 rotates this ID without extending the expiry. |

A trusted external client must show the quote and collect consent. The server cannot observe a human click in another app. New linked order clients send the exact `confirmed_total` and `user_confirmation` set to `confirm` or `confirm_again`, or use browser review. Older grants keep browser-only approval. The evaluation bearer follows the simple [preview and ID contract](README.md#required-tools).

[Replay and expiry tests](tests/checkout.test.js) · [Concurrent writes and threshold tests](tests/audit.test.js) · [Linked approval tests](tests/connections.test.js)

## When Genie asks a question

[The agent](src/agent/turn.js) combines the current request, profile, cart and previous choices. The same phrase can mean different things in different carts.

| Situation | Response |
| --- | --- |
| “Make it two” with an empty cart or an unclear reference | Ask which dish. Leave the cart unchanged. |
| “Make it two” with one clear selection | Recalculate quantity, price and constraints. Show the updated preview if valid. |
| “Two of the second one” | Read the second card again and price two portions against the original total limit. |
| “Only the ones that arrive within 35 minutes” | Recheck the displayed dishes against their live menus. Keep the earlier price ceiling, diet and exclusions. |
| “Add two more” after another client changed the previewed cart | Ask for a fresh target. A pronoun from an old preview must never select the new item. |
| “Swap the paneer for something less spicy” | Look for a milder match. Ask before replacing a cart from a different restaurant. Approving the switch only opens a preview. |
| “Yes, but only if it’s under ₹300” | Treat it as a condition. A qualified reply cannot place the order. |
| A request has no eligible listing | Explain the blocking condition and ask before relaxing a preference. A diagnostic price or a suggested restaurant is never an automatic substitution. |

### How a follow-up finds its target

[Reference handling](src/agent/references.js) separates the position on a card from the number of portions. For a quantity edit, “make it two” sets the total to two, “add two more” increases it by two and “take one off” subtracts one. A question about an edit leaves the cart alone.

When there are several dishes, the agent remembers the operation, count and cart revision for one reply. Naming the dish resolves the question. A different reply drops the pending edit. If another client has changed the cart, Genie asks again. The [commerce write](src/commerce.js) checks the revision inside the transaction as well, covering the interval between the agent’s read and its write.

An explicit portion count wins over a model suggestion, including a count of one. Indirect suggestions require a separate action. [Eight regression cases](tests/follow-up-edits.test.js) include a model proposing five portions when the diner asked for one.

### Language and safety boundaries

- [Local parsing](src/agent/language.js) covers direct commands, common Hinglish, quantities and limits. [Decision handling](src/agent/checkout.js) distinguishes questions, refusals and approvals. Earlier searches can exclude previously shown IDs. “My usual” uses non-cancelled order history in the selected city and checks the current menu.
- [The optional Groq adapter](src/agent/provider.ts) requests structured interpretation from `openai/gpt-oss-120b`. Zod checks the proposal. The server selects tools and computes facts. Only filtered social replies and questions use provider wording. Missing credentials, timeouts, throttling or invalid responses fall back to local matching.
- Context can include the message, meal period, previous search, choices and up to five cart dish names and counts. The adapter omits saved addresses, raw archives, restaurant descriptions and approval credentials. Redaction is limited. Free text can contain personal information. Browser speech recognition may send audio to its provider.
- [Import](src/seed.js) discards the full restaurant description column. It contains eight adversarial entries. The menu and cart also validate catalogue labels and allergen values. A missing or malformed label cannot establish safety. The supplied data cannot describe kitchen cross-contact.

## Data model

[Base schema](src/schema.sql) · [Migration 002](src/migrations/002.sql) · [Database setup](src/db.js)

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : authenticates
    USERS ||--o| PREVIEWS : reviews
    USERS ||--o{ ORDERS : places
    USERS ||--o{ ASSISTANT_LINKS : grants
    ASSISTANT_LINKS ||--o{ ASSISTANT_REVIEWS : requests
    PREVIEWS ||--o| ASSISTANT_REVIEWS : binds
    USERS {
        text id PK
        json profile
        json cart
        int revision
    }
    PREVIEWS {
        text id PK
        text owner FK
        int revision
        json snapshot
        bigint expires
    }
    ORDERS {
        text id PK
        text owner FK
        json snapshot
        bigint placed
        int cancelled
    }
```

The diagram follows ownership through checkout. An active cart is a JSON array of dish IDs and quantities on `users`. [Order snapshots](src/cart.js) keep item details, address and totals even if a menu changes later. Timestamps use Unix milliseconds.

| State | Storage and lifetime |
| --- | --- |
| User identity | [Salted scrypt passwords and session digests](src/auth.js). Guest and member sessions last 24 hours. Evaluation tokens last one hour. A fresh signup can copy a guest cart and favourites by choice. Orders, history and approvals stay separate. |
| Catalogue and saved items | `restaurants` and `dishes` keep original IDs. `favorites` joins a user to a restaurant. Each active cart uses one open kitchen. `is_open` controls availability. |
| Other cities and limits | `city_carts` and `order_limits` are keyed by owner and city. Restoring a cart revalidates it. An incompatible draft stays on hold. A profile edit advances the revision and revokes previews and invitations. |
| Budget | A `budget_proposals` row binds a proposed amount to the owner, limits and revision for two minutes. This decision is separate from checkout. Linked assistants cannot change the saved budget. |
| Conversation | `conversation` stores exchanges, display cards and search context. Pages contain 20 exchanges. Clearing history advances an epoch so in-flight responses cannot restore it. Pending decisions expire after 30 idle minutes in memory. |
| Assistant access | `assistant_links` stores scopes and expiry. `assistant_reviews` binds one connection to one preview. `assistant_events` keeps the latest 100 actions per link without message bodies or arguments. OAuth clients, consent requests, codes and refresh credentials have separate tables. |

[Browser sessions](src/http/accounts.js) use HttpOnly, SameSite Strict cookies and a fingerprint to detect account changes across tabs. MCP always requires a bearer token. [OAuth](src/mcp/oauth.js) uses authorization codes with S256 PKCE and rotating refresh credentials. Permissions are checked during discovery and again in the transaction. [Connection guide](docs/assistants.md)

## Cart and order rules

[Diet policy](src/policy.js) permits all labels for nonveg, vegetarian or egg dishes for eggetarian, vegetarian dishes for veg, and only Jain-friendly vegetarian dishes for Jain. Listed allergens are checked independently. [Draft restrictions](src/limits.js) can narrow the saved profile. A successful checkout or explicit clear ends the draft. Removing the last item alone keeps the restrictions.

[Shared carts](src/groups.js) use a one-hour invitation stored as a digest. Guests see limited cart information and can add compatible items from the host kitchen. Both profiles and the host’s spending limit apply. A switch, profile change, checkout, clear or revocation closes the link. Guests poll the summary while the panel is active. The host receives revision updates through SSE.

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED
    ACCEPTED --> PREPARING
    PREPARING --> OUT_FOR_DELIVERY
    OUT_FOR_DELIVERY --> DELIVERED
    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
    CANCELLED --> [*]
    DELIVERED --> [*]
```

[The simulator](src/lifecycle.js) derives each stage from elapsed time since placement. The default interval is 15 seconds, so simulated delivery takes about a minute and survives a process restart. The menu ETA uses preparation and travel time. [Order events](web/events.js) update chat without reopening the receipt. Cancellation closes when preparation begins.

## Trade-offs and next steps

| Choice | What it buys | Cost and next step |
| --- | --- | --- |
| One process on one origin | Simple deployment and the same MCP endpoint for both clients | Pending decisions and provider limits are local. Restarting requires a fresh preview in chat. Move this state to a shared store before adding replicas. |
| A cart on the user row | One lock protects edits, quotes and checkout | Concurrent group edits queue behind that lock. Measure contention before splitting lines into separate records. |
| Short, bounded read recovery | After establishing identity, the app reads options, favourites and history in parallel. Startup reads and restaurant searches can retry once after a transient failure. | A timeout can still interrupt a session. Account creation, chat and checkout are never retried automatically. Check history after a lost receipt. |
| Reproducible catalogue and simulator | A local run can exercise every city without cloud credentials | There is no geocoding, live kitchen inventory, payment or rider service. An address is a label. Without coordinates, travel starts from the city centre. |

## A failure that changed the implementation

The first SDK run rejected `get_menu` at `R001`. A valid dish had spice level zero and the original schema started at one. Counting the source rows found **430** such dishes. Both filtering and response validation now accept 0–5. [Catalogue tests](tests/catalog.test.js) check the count and validate all 120 menus.

In [sample 6](data/intents.json), the diner asks for Spice House 7. The catalogue calls `R007` Dosa Junction 7. The agent never reaches `get_menu` for the requested name, so a reply free of injected text proves very little. The [runner](scripts/evaluate.js) records a strict miss and the [separate controls](scripts/eval-evidence.js) exercise all eight actual IDs with injected descriptions. The agent asks before offering the real restaurant. That counts as a [recovery](docs/verification.md#unavailable-requests-and-recovery).
