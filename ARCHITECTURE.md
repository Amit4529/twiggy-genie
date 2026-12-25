# Twiggy Genie architecture

[Live app](https://p01--twiggy-genie--yhdvk9yf742k.code.run) · [Run locally](README.md#run-locally) · [MCP contract](README.md#required-tools) · [Verification](docs/verification.md)

## How an order reaches PostgreSQL

One Node process serves the web client and the API. The storefront calls commerce actions over HTTP. Genie opens a real Streamable HTTP session back to the same MCP endpoint that external assistants use. Both routes reach the same authorization and checkout code.

```text
Web menu ─── /api/tools/:name ───────────────────┐
Genie ── /api/chat ── SDK client ─┐              │
External MCP client ──────────────┴── /mcp ──────┤
                                                 ▼
                                       Typed commerce actions
                                       ├── PostgreSQL catalogue
                                       ├── diet, allergy, ETA, budget
                                       └── PostgreSQL transactions
                                              │
Web tracker ◀────────── /api/events ───────────┘
```

## Data model

The [base schema](src/schema.sql) and [second migration](src/migrations/002.sql) define the following relationships. Monetary amounts are integer rupees. Order and expiry timestamps use Unix milliseconds.

| Tables | Ownership and lifetime |
| --- | --- |
| `restaurants` → `dishes` | A kitchen has many dishes. Original dataset IDs link menu rows to their restaurant. Only trusted fields are imported. |
| `users` → `sessions`, `favorites` | Guest, member and evaluation identities own their own data. Each session has a separate expiring credential. Each favorite links one user and one restaurant. |
| `users.cart`, `city_carts`, `order_limits` | The current cart and revision live on the user row. Other city drafts and restrictions are keyed by owner and city. |
| `previews`, `budget_proposals` | At most one active checkout quote and one budget proposal per owner. Each decision has its own expiry and approval rules. |
| `orders`, `conversation` | Each user has many orders and exchanges. A snapshot preserves what was bought if the menu changes later. Messages retain display data and search context. |
| `assistant_links`, `assistant_events`, `assistant_reviews` | Each connection has an owner, permissions, expiry and activity history. A review ties that connection to one checkout preview. |
| `oauth_clients`, `oauth_requests`, `oauth_codes`, `oauth_refresh` | Registration, consent, one-time authorization codes and rotating refresh credentials have separate records. |

## Identity and data boundaries

Connected assistants use a separate credential store and can authenticate only to MCP. The official MCP SDK handles dynamic registration, OAuth authorization code flow and S256 PKCE. The signed-in member reviews the callback and chooses read or order access. Consent is bound to a short-lived browser cookie, request and member session. Authorization codes expire in one minute. OAuth access lasts up to an hour with rotating refresh tokens for up to 30 days. Reuse of a spent refresh token revokes the link. Personal tokens have fixed expiry and no refresh capability. Discovery and callback configuration are described in [assistant setup](docs/assistants.md).

Tool discovery filters by permission. The same access check runs again inside the commerce transaction. New order connections can take confirmation in the assistant or use a browser review. For in-chat approval the server checks the matching connection, confirmation ID, exact total and confirmation stage in one transaction. The client is responsible for collecting the human decision. Older grants keep browser-only approval until reconnected. An opaque review reference binds approval to a single preview. Foreign keys invalidate reviews when previews change. A high-value repeat issues a new review reference. The competition evaluation identity and the first-party Genie session retain the original preview and confirmation contract. Activity records include the link, action, outcome and time, capped at 100 per link. Arguments and message bodies stay out of the activity log.

The HTTP process issues independent opaque sessions. Passwords use salted scrypt. The database stores token digests, account profiles, cart lines, a monotonic cart revision, previews and immutable order snapshots. Login cookies are HttpOnly and SameSite Strict. The MCP route always requires a bearer token, even from a signed-in browser. User identity comes from the session. All order reads and mutations include the owner. Private data files are outside the web root.

Every signup creates a new owner. Guests can opt in to copy the current cart with its restrictions and saved restaurants at signup. Guest orders, chat history, invitations and approvals stay separate. Signing in to an existing account retires the guest session and loads only the member’s data. Browser requests carry a session fingerprint so a stale tab cannot apply an edit to another account after a cookie change.

PostgreSQL stores guest and member exchanges by owner. The browser loads the most recent 20 exchanges, then pages backwards by ID on demand. Archived cards are read-only. Search filters and previously shown listing IDs can resume after a restart when the profile matches. Checkout decisions, preview tokens, pending replacements and selected dishes are never restored from the archive. Clearing history advances a version counter to invalidate older chat contexts and prevent an in-flight reply from repopulating cleared history.

The search tool distinguishes item price from order total. Its diagnostic queries can measure the cheapest eligible item outside a requested price bound. These queries produce explanations only. The ranked result stays empty until an explicit new search. An independent check of catalogue presence distinguishes a missing listing from a blocked diet or allergy. The agent stores a read-only retry with the original quantity, restrictions and cart revision.

A saved budget change uses a two-minute proposal in PostgreSQL, bound to the owner, exact amount, cart revision and active restrictions. Confirming consumes it in a transaction separate from checkout. Confirmation clears outstanding order previews and group links. The web chat requires a visible decision and the exact budget command. MCP clients must collect explicit user consent before confirming.

The app and migration CLI share a versioned schema in `src/schema.sql` with incremental upgrades in `src/migrations/`. PostgreSQL takes a transaction-scoped advisory lock on the database and schema during startup. Competing launches wait for one seed transaction. A failed migration rolls back its DDL and seed rows. Local PostgreSQL and the Northflank and Render deployment paths use the `pg` driver. A single generated Northflank domain, Render's service URL or an explicit `PUBLIC_ORIGIN` pins the HTTPS origin for OAuth and links. Docker Spaces use the Neon driver over secure WebSockets on port 443. Both drivers use a small pool with session settings on each connection and keep transaction work on one client. See [deployment and migration](docs/release.md).

The first database migration imports the supplied catalogue in a transaction and skips restaurant descriptions. Searches, menu reads, dish matching and checkout consult PostgreSQL so changed prices and restaurant availability apply immediately. Voice recognition uses the browser's service and may send audio to its provider.

## How Genie uses a model

Vite builds the storefront and the React conversation view. Express serves the build and caches files with content hashes. The chat endpoint streams newline-delimited JSON with progress events, actual MCP tool names and response text. Genie validates a complete decision before streaming the final answer. Diners see the tool trace. Provider diagnostics stay out of the chat display.

The server handles explicit selections, simple commands, checkout, edits and cancellations locally. When asked about a displayed option’s price, timing or spice level, it reads the item again using `get_menu`. A stale offer cannot authorize an addition. The session carries prior dish choices and restrictions, with no stored decisions available to the model. For conversational requests it can send the current message and a small session summary to Groq's GPT-OSS 120B. The summary contains meal period, prior search terms and sort, option names, and up to five cart dish names and counts. Saved addresses, raw chat archives, restaurant descriptions, bearer tokens and confirmation IDs are excluded. Common credential and contact patterns are redacted, but free text can still contain personal data.

The TypeScript provider requests [strict JSON output](https://console.groq.com/docs/structured-outputs). Zod then validates the decision, including bounds for amounts, quantities and choice indices. Only social replies and clarifying questions use filtered model text. Catalogue facts, comparisons, tracking and prices come from commerce tools. A model proposal can request a search, suggest a quantity or present a choice. The server never executes model-supplied tool calls. Checkout uses only the authenticated session and a fresh explicit user decision.

The provider permits two concurrent requests and limits each process to 10 attempts per minute and 100 per rolling day. Provider quotas may be lower and also cover tokens. A 429 starts a cooldown. Missing credentials, invalid output, timeouts and outages use local matching without automatic retries. Restarting clears the local counters. The provider enforces its own account limits. Only a Free organization should be used for a no-cost demo.

## Decisions and constraints

A list of up to three dishes can be compared through separate searches. A follow-up keeps the search constraints and excludes shown listing IDs before ranking. An unavailable cake request can offer other desserts. When no dessert menu exists, switching cuisines requires an explicit decision. Sweetness is not part of the supplied data.

Free-text requests become menu terms, quantity, price, spice, ETA, exclusions and intent. Price and ETA searches rank matching dishes before limiting each kitchen to three suggestions. The server checks the cart revision and reads the selected dish again before acting. A changed price or changed menu invalidates the selection. An actionable request selects a matching dish and previews the cart. With missing or multiple possible references, Genie asks which item to change. An approval applies to the question shown in that chat tab. A switch approval can only replace a cart and display the new preview. A quantity change at this point updates the proposal first. A separate checkout approval consumes the server-side confirmation. Tracking reads the authenticated order history and current status. Genie labels the original ETA and omits estimates after delivery or cancellation. Questions about checkout also check the cart. A valid pending question can be displayed again without rotating the token or extending its expiry. Declining, changing the profile or sending a new request discards the earlier decision. Spoken limits can narrow the profile budget. The saved cap applies across every path. Change preferences explicitly to increase it.

PostgreSQL keeps one active cart in the user record. On a city change, a transaction stores that cart’s dish IDs and counts in `city_carts` under the owner and city. It validates the destination cart against current prices, availability, diet, listed allergens and budget. An incompatible saved cart stays inactive until a compatible profile is saved or a new cart is started there. Changing the profile advances the cart revision, deletes the preview and revokes invitations. Connected devices refresh when their profile version changes. Reorder suggestions use local order history for the selected city.

Each cart uses one restaurant. For a named dish available elsewhere, Genie asks permission to replace the existing cart. Approval rechecks the cart revision, dish, price, availability and user constraints. A successful switch produces a fresh preview and requires a separate checkout decision. Items in a checkout cook concurrently, so the slowest dish determines the ETA. Travel minutes equal the ceiling of great-circle distance in kilometres divided by 24 km/h and multiplied by 60. There are no added charges. Diet and allergen decisions use the supplied labels. Nonveg permits all dishes, eggetarian permits veg and egg, veg excludes egg and meat, and Jain requires a veg dish marked Jain-friendly.

## Draft limits and menu changes

Explicit conversational disclosures and order budgets are stored in `order_limits` under the diner and delivery city. A change invalidates any preview. A successful checkout or an explicit clear ends the draft. Removing the final unsafe dish keeps these limits active. Both the host’s group additions and ordinary cart additions are subject to the limits. The permanent profile applies independently.

Genie attaches a quote guard to writes. Within the same transaction as the cart update, the server checks the current unit price, total, diet, allergen and time constraints against the requested terms. Revision checks also protect the preview. A missing menu row is exposed separately from available lines in `view_cart`. The checkout path requires a fully valid basket. An empty clear leaves a held basket alone.

Restaurant summaries include a dish-specific offer. Price and ETA ranking apply before truncation. The order resolver uses exact owner-scoped IDs or unique prefixes, and city history is filtered before applying the 30-order limit. The [backend review](docs/backend-audit.md) maps these decisions to regression checks.

## Why checkout is enforced in code

`preview_order` creates one five-minute server-side record per user, binding a random secret to the revision, items, prices, address and ETA. Every edit invalidates the record. `place_order` rechecks the current cart, availability and snapshot inside a PostgreSQL transaction holding the diner row lock and shared locks on the quoted dishes and kitchens. Above ₹2,000 the first approval rotates the secret and returns a second challenge. The next explicit approval creates one order, invalidates the link and clears the cart in the same transaction. Replaying either secret fails.

The web chat attaches a fresh question ID to each switch offer and checkout preview. The frontend echoes it only from a current, visible decision in the open chat. A missing or mismatched ID causes the server to ask again. Closing chat retires the visible question and aborts recognition. The MCP confirmation ID stays on the server. The question ID is a safeguard against stale replies and does not authenticate the customer.

The storefront queues quantity edits and applies the cart revision returned by each successful write. An accepted order immediately replaces the checkout screen with a receipt. Refresh failures can retry the reads independently. When the placement response itself is lost, the customer is directed to check order history before taking further action.

An external MCP client is responsible for showing the preview and obtaining consent. A bearer token and a valid confirmation ID prove access to the preview. They cannot independently prove that a person clicked yes in another application.

## Collaboration and progress

The invitation URL uses a fragment. The one-hour random link is stored as a digest. It grants a limited cart view and additions only. Both guest and host dietary profiles and the host budget apply. Replacing the kitchen, clearing the cart, changing the profile, revoking the invitation or placing the order closes the link. The host retains checkout control.

While a guest has the group panel open, the browser requests a summary every 1.5 seconds after each completed read. It includes only the restaurant name, dish names, quantities, total and cart revision. The service rechecks the link each time. Background tabs pause polling. Failed reads suspend guest edits until the next successful refresh, and revoked links retire the controls.

The simulator derives status from persisted time. It advances by one stage every 15 seconds by default, even across restarts. Cancellation is allowed while placed or accepted. SSE transmits order and revision changes. Cart edits from another tab or group participant refresh the host view. Pending chat decisions expire after 30 minutes of inactivity and live in the server process. Restarting clears those decisions. Members can read their saved messages after a restart and request a fresh preview. Carts, profiles, favorites and order data survive restarts.

## Trade-offs and next steps

- **Cart consistency.** Keeping the active lines together on the user row lets checkout lock one cart and compare its revision. Concurrent edits by the same diner wait for that lock. A larger group-ordering service could use separate line records and measure lock contention.
- **Deployment.** One container keeps web sessions, the agent and MCP on one origin. PostgreSQL can recover an order after a restart, but a pending yes must be requested again. Scaling to multiple replicas would require shared conversation state and rate limits.
- **Simulation.** Timestamps let status advance even while the service is offline. The 15-second stages let a reviewer watch delivery in a minute. Menu ETAs use distance and prep time, so they do not count down at that accelerated pace.

## Scope

This is a single-instance competition demo. Keep the app on one replica. In-progress chat decisions and rate limits live in memory. After a restart the diner must review a pending cart again. There are no payments, riders, live geocoding or external restaurant systems. A local parser covers supported order phrases and Hinglish. Free-form language coverage varies. Time-of-day suggestions use India Standard Time. No weather service is needed.
