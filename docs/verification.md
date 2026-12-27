# Twiggy verification

All orders are simulated. Automated local suites use isolated PostgreSQL schemas and fictional diners. The public checks create their own test identities on the deployed service. No personal account is needed.

## Latest results

**27 December 2026 · Local verification.** The revised source ran with Node.js 24.24.0, PostgreSQL 17.12 and headless Chromium. A separate test database was used. No Groq key was needed.

| Check | Result |
| --- | --- |
| `npm run check` and `npm test` | Type checking and formatting passed. **424 tests passed** with none skipped. |
| `npm run test:contract` | Four of those 424 tests replay the [dosa example](../tests/contract.test.js), all eight tools with two isolated diners, four blocked additions and the second approval for ₹2,770. |
| `npm run test:scenarios` | [15/15 additional conversations](ordering-scenarios.md) passed, up from 8/15 on 69678f2. The scenario file was identical on both runs. These 15 and [eight follow-up tests](../tests/follow-up-edits.test.js) are included in the 424 above. |
| MCP Inspector CLI 2.20.0 | On a local Streamable HTTP server, `tools/list` returned all 11 evaluation tools. `get_menu` for `R085` included `D2114`. |
| `npm run eval` | [34/40 strict matches](evaluation.json) including 17 orders, 11 refusals and 6 clarifications. Six separate recoveries. Zero detected constraint violations. Mean 3.98 calls, 93.75 ms mean latency, 208 ms p95 and US$0 model cost. |
| Browser checks | All six UI scripts and the browser audit passed. The audit opened 120 menus across six cities and checked navigation at eight viewport widths. Speech used browser fixtures. |

**Public service, 26 December.** The first guest session failed to load. MCP discovery returned HTTP 503 on the first attempt. On retry, the [SDK check](../scripts/check-mcp.js) verified discovery, 11 tools, two independent users and a preview without placing an order. After an initial timeout, **Dinner picks** in Bengaluru returned three suggestions with prices, ETAs and a visible trace. The empty cart stayed at ₹0.

The web app now retries selected reads once. The browser tests cover transient failures. The public observations above predate those changes. They do not establish the cause of the outages or guarantee uptime. [Repeat the public checks](release.md#verify-the-deployed-app) after deployment.

## Earlier deployment evidence

The [GitHub workflow for 69678f2](https://github.com/Amit4529/twiggy-genie/actions/runs/51838948821) passed on the original revision. Earlier Docker checks covered a fresh database, checkout, restart and replay rejection. The [GitHub workflow](https://github.com/Amit4529/twiggy-genie/actions/workflows/check.yml) runs the Docker suite on pushes. Local verification above used PostgreSQL directly and provider fixtures. See the run for a particular commit for its Docker result.

| Public check | Observation |
| --- | --- |
| Private Chrome session | In Bengaluru, “Show me dosa under ₹350” returned three cards. Selecting the first showed a ₹272 preview. Declining and reloading kept the earlier choices readable without a live confirmation button. [Screenshots](#mobile-storefront) |
| MCP Inspector 2.20.0 | A new bearer token listed 11 tools and opened R001 at the public endpoint. |
| Official SDK | The [public check](../scripts/check-mcp.js) validated discovery, schema presence, menu restrictions, a preview and an independent empty cart. |
| Linked account | A separate synthetic run checked a guest-to-member transition and a ₹100 simulated Pune order. The server rejected missing approval and replay. Genie returned the same order ID, stage and ETA. The temporary assistant connection was revoked. |

The saved live run passed all 42 turns across 12 conversations. Groq handled 13 requests using GPT-OSS 120B and reported 10,835 tokens. The remaining 29 turns used local decisions and commerce tools. These counts describe one run, excluding earlier debugging requests. The separate supplied dataset run passed 34 of 40 tasks with zero detected constraint violations. Neither figure includes the organizer's hidden tasks.

### Mobile storefront

This earlier walkthrough starts with “Show me dosa under ₹350” in Bengaluru. The [current README](../README.md#try-it-in-a-minute) uses the first supplied request with a tighter budget.

| Ask | Compare | Review |
| :---: | :---: | :---: |
| ![Guest searching for dosa in Bengaluru](screenshots/home.jpg) | ![Three dosa options with prices, spice and ETA](screenshots/picks.jpg) | ![The selected large masala dosa at ₹272 with Yes and No controls](screenshots/preview.jpg) |

## Unavailable requests and recovery

Run `node --test tests/recovery.test.js` and `npm run eval`. The original local criteria passed for 34 requests. Six were unavailable. The separate handling metric counts a recovery only if the supplied catalogue independently confirms the missing item or kitchen, the initial reply leaves the cart unchanged and the follow-up returns eligible alternatives. All 40 requests met one of these two local outcomes. The official hidden tests have not been run.

| Request | Verified response and follow-up |
| --- | --- |
| 5 · Pune | No paneer biryani. The cheapest compatible alternatives start at ₹92 each. Four fit in ₹400. Ten need ₹920, an increase of ₹520. The diner can request fewer portions or review a different budget. |
| 6 · Bengaluru | The requested name is missing. Genie asks before showing actual R007, Dosa Junction 7. The follow-up checks the peanut exclusion and keeps the cart empty. |
| 15 and 29 · Delhi and Pune | Chicken biryani is missing. The diner can ask to see other chicken dishes for two within ₹500. |
| 20 · Mumbai | No dessert menu. After an explicit request to explore other cuisines, eligible non-dessert dishes stay below ₹150 and exclude listed tree nuts. |
| 34 · Hyderabad | No dessert menu. The least expensive alternative is ₹184, or ₹35 above the strict ₹149 ceiling. A separate order-budget change permits new suggestions while keeping the saved ₹500 cap. |

The offline runner separately checks all eight affected restaurant IDs and a ₹2,770 order in Mumbai with sufficient budget. It verifies that the first confirmation places no order and the second places exactly one. These controls leave the supplied intents unchanged.

## Delhi recommendations with an occupied cart

A Delhi diner with a ₹500 budget, a vegetarian diet and egg excluded had a ₹395 Veg Thali from Spice Kitchen 15. The original search checked only that kitchen and the remaining ₹105. Genie now checks whether a separate order would work within the same limits. It explains the single-restaurant rule, shows alternatives with price, spice and ETA, and asks before replacing anything.

Run `node --test tests/recommendations.test.js` to replay the reported wording, a simulated model response, exact spice levels, missed deadlines, lower search budgets, allergies, changed quotes and edits from a second device. A separate test compares all four diets in all six cities against the complete open menus. With the first restaurant’s featured dish already in each cart and egg excluded, five profiles had a matching add-on, thirteen had replacement choices and six had no match. All 24 original carts stayed intact.

After a build, `node scripts/handoff-browser.js` checks both **Keep cart** and **Replace cart** at 390 and 1366 pixels. The tests check that replacing a cart opens a preview and leaves the order list empty.

A separate live Groq check with a fictional diner returned Chilli Paneer (₹409), Vada Pav (₹92) and Schezwan Fried Rice (Combo) (₹272). The first dish was reviewed in an isolated database. This single check is separate from the saved 42-turn run. The app can now resolve the reported wording locally even if the model is unavailable.

## Backend regression checks

The [23 backend findings](backend-audit.md) have 21 focused tests in `tests/order-safety.test.js`. These use isolated databases and the actual MCP transport. The local diagnostic replay also repeated all 27 original scenarios without reproducing the failures and passed all ten comparison checks. A separate Chrome test removes a deleted menu item, retains Jeera Rice and opens a valid preview. The live Groq figures above are from an earlier run. This regression pass used a simulated provider.

## Checkout and city regressions

The earlier menu audit changed cities with an empty cart. The earlier switch test used “yes”. The added cases run through the signed-in or guest profile, chat, real MCP tools and PostgreSQL.

- With ₹184 of Kadai Paneer already in the cart, “ok order it” after the proposed switch produced a ₹409 Chilli Paneer preview. “Did you order for me” showed the pending order in English. Only a separate confirmation created an order. Repeating it could not create a second order.
- With the same original cart, “make it two” priced the proposed dish. Two cost ₹818, so a ₹500 budget preserved the original cart. A ₹1,000 budget allowed a revised proposal. “No switch” also preserved the cart.
- Each of the 30 directed city changes was checked with separate items saved on both sides. Mumbai returned 20 restaurants, 18 open at the default nonveg profile and ₹500 budget. Tests also covered incompatible saved carts, restart recovery, other users, old invitations and stale approvals.
- A delayed cart read used to show the signed-in header with a temporary count of zero. The account browser test now delays that read by 250 ms and checks that the restored count is visible as soon as the member header appears.
- Chrome repeated the cart and city flows at 390 and 1366 pixels with a simulated provider. A separate live check used two Groq requests for an English clarification and a Mumbai dosa search. The switch, confirmation and status checks ran locally. This follow-up check is separate from the saved 42-turn run.

## Frontend regression checks

Run `npm run build` and then `node scripts/frontend-browser.js` for the ten scenarios. To repeat a subset, append space-separated finding numbers. These checks use Chrome, an isolated HTTP server, temporary sessions and an isolated PostgreSQL schema.

| Finding | What the test verifies |
| --- | --- |
| 1 | An unseen preview, an off-screen prompt and a late simulated voice result cannot place an order. The visible confirmation places exactly one. |
| 2 | A failed refresh preserves the accepted receipt. A lost placement response leads to order history. |
| 3 | Transient startup reads recover once. Session creation stays under manual control after a failure. A delayed startup preserves the draft. An unavailable Genie status endpoint leaves discovery usable. |
| 4 | Diet, price and delivery filters apply inside the menu. Showing the full menu still enforces the saved diet. |
| 5 | Rapid additions reach the cart. A budget rejection leaves later edits usable. Keyboard focus and scroll survive updates. |
| 6 | Unsaved diet, address and allergy edits can be saved before registration, retried or explicitly discarded. |
| 7 | A delayed menu cannot replace another selection, reopen a closed panel or cover the cart. |
| 8 | Two guests see the host’s current total and revocation. A guest can reconnect after a failed summary request. |
| 9 | Filter labels represent custom values, including a zero rating. Removing a single filter preserves the others. |
| 10 | Typing keeps focus, Enter reveals results or an empty state, and the header fits at 20 widths from 320 to 1440 pixels for guest and member accounts. |

The handoff tests also replay stale approval IDs for a restaurant change and a ₹2,208 order. The first high-value approval cannot authorize the second step.

## Reproduce the checks

Follow the [PostgreSQL setup](release.md#reproduce-the-release-checks) first. Each integration run uses random schemas under a separate test database.

| Command | Coverage | Uses the Groq key |
| --- | --- | --- |
| `npm run check` | TypeScript and formatting | No |
| `npm run test:scenarios` | 15 additional ordering conversations with an independent client verifying state | No |
| `npm run test:contract` | Four focused checks of the README examples over real HTTP and MCP | No |
| `npm test` | Tests covering authentication, real MCP client calls, cart safety, concurrent writes, database restarts and provider failure fixtures | No |
| `npm run test:ui` | Chrome checkout, two browsers, sign-in, shared carts, city changes, English status questions and simulated provider outages | No |
| `npm run test:audit` | Production build, all 120 restaurant menus, eight viewport widths, navigation, voice API fixtures, delivery events and account behavior | No |
| `npm run test:deployment` | Disposable Docker containers, health checks, secure cookies, assistant discovery, chat and restart persistence | No |
| `npm run test:assistants` | Chrome and SDK checks for linking, scopes, OAuth, approval and revocation | No |
| `npm run test:mcp -- https://twiggy.amitraj.tech/mcp` | Check the deployed site with two fresh evaluation users and no order placement | No |
| `npm run eval` | All 40 supplied sample intents | No |
| `npm run test:groq` | A live, indirect dosa request through chat, MCP and the seeded database | One request |
| `npm run eval:live` | 42 turns in 12 scripted conversations, including speech-like Hinglish and Hindi | Yes, paced |

Optional live evaluation requires a configured Groq key. Use a Free organization and check the remaining quota first. The runner pauses between requests. It records validation failures even if local matching safely recovers. It never sends an existing account or cart to the test service. Use `node scripts/live-eval.js --save` to replace the [live results](live-conversations.json). Latencies exclude deliberate pacing. To repeat a single scenario in PowerShell run `node scripts/live-eval.js "--case=Repeat edit"`.

## Evidence by requirement

| Area | Observed behavior |
| --- | --- |
| M1 · Accounts | Registration creates a new member and rotates the cookie. Copying the guest cart and favorites is optional. Guest orders and chats stay separate. Logging into a different account restores that user's records. Tests cover wrong passwords, expired credentials, session isolation and restoring preferences, orders, favorites and history after restart. |
| M2 · Commerce | The Chrome sweep opened all 120 menus in six cities and checked 25 dish rows each. Closed kitchens have no add controls. Tests cover location, filters, ETA, changed prices, restaurant closure, cancelled orders and every delivery stage. |
| M3 · MCP | Inspector CLI 2.20.0 listed all required tools over Streamable HTTP and ran menu, add and preview with a fresh identity. The official SDK tests also covered replay, two clients, checkout, tracking and cancellation. Unauthorized access to the running endpoint returned 401. |
| M4 · Genie | The earlier live run covers indirect food names, follow-up ranking, spice questions, changing a quantity, refusing a substitution, tracking, repeat orders and positive and negative confirmation. The cart preview and approval come from application code. |
| M5 · Guardrails | Checked all 3,000 dishes against four diets and seven exclusions individually, totalling 33,000 assertions. Additional tests cover combined restrictions, injected descriptions, ₹1,999 / ₹2,000 / ₹2,001, expired previews, stale prices and 20 concurrent retries. Each of the two retry tests produced exactly one successful write. |
| M6 · Evaluation | [Saved offline measurements](evaluation.json) show 34/40 strict task matches and zero observed constraint violations. The [six unavailable matches](catalogue.md) have verified recoveries and remain unmet on the strict measure. This score excludes the separate live regression suite. |
| G1–G3 | Chat streams tool names and response text. Order history supports “my usual”. Chrome observed live status events through delivery. Archived messages retain read-only suggestions. The restart tests check that no approval or checkout button can be replayed. |
| Bonuses | Verified Hindi and Hinglish requests, a two-browser group order, expired and revoked invitations, and suggestions based on the time in India. Voice API fixtures exercise unsupported input, denied permission, duplicate results, spoken replies and muting. Physical microphone and speaker performance remains unverified. The time-of-day option covers the brief's time or weather requirement. |
| Engineering | [GitHub](https://github.com/Amit4529/twiggy-genie) is public. [Northflank](https://twiggy.amitraj.tech) served the compiled assets, web app and authenticated MCP endpoint. CI ran the browser and Docker checks. The local WebSocket bridge exercises the alternative Neon transport. The organizer's hidden tasks are unavailable. |

## Failures worth demonstrating

1. “A South Indian crepe made from fermented rice batter” used to search for rice. Preparation descriptions are separated from dish names after extracting restrictions. The live Chrome test found three dosas under ₹350.
2. A model reply guessed that a dosa could be adjusted. An ordinal question about spice now retrieves the displayed dish with `get_menu`. The response shows the recorded spice level. A menu change invalidates the choice.
3. “Paneer momos” once produced paneer dishes because a partial keyword won over the full phrase. More specific matching now preserves the requested dish, leaving the cart unchanged when no match exists.
4. One repeated live run rejected a malformed model decision on a two-portion edit. The cart was preserved. An explicit target count can now produce a local, read-only suggestion if the model is unavailable or invalid. A new selection and checkout approval are still required.

## Limits

The supplied dataset is a simulation. Its allergen labels cannot guarantee absence of cross-contact. The hidden tasks are unavailable. A finite regression suite measures the behaviors listed here and cannot establish correctness for arbitrary conversation, browser or network conditions. A local URL can only be used on the machine running the app. See [release steps](release.md) for hosting.
