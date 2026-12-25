# Backend and MCP regression review

The review covered 20 behavioral findings and three contract or presentation risks. The original diagnostic grouped 27 cases under those findings. The permanent regression suite uses the project’s real HTTP and MCP paths, the official SDK, isolated PostgreSQL schemas and synthetic diners.

Run `node --test tests/order-safety.test.js` from the repository root for the focused checks. Run `npm test` for the full suite. Use `npm run check`, `npm run test:ui`, `npm run test:audit` and `npm run eval` for the other verification steps. Google Chrome is required for the browser suites. No Groq key is needed for these tests.

## What changed

| Audit number | Protection and acceptance check |
| --- | --- |
| 1 | Dietary declarations and listed allergens apply to the active order. Reject peanut Lemon Rice even after a second tab or a new preview. A late disclosure retires the old preview. |
| 2 | Resolve “last” by placement time with an insertion-order tie break. A cancelled latest order cannot redirect cancellation to an older one. |
| 3 | A ₹300 spoken cap blocks two ₹272 portions. A valid explicit budget revision may change the order cap within the saved profile limit. |
| 4 | Validate the quoted price, total and requested constraints inside the cart transaction. A ₹272 to ₹450 menu change leaves the basket and revision intact. |
| 5 | “Please remove dosa” removes a line. A removal with unrecognized phrasing asks before acting. |
| 6 | “Remove one dosa” from three leaves two. A subtraction larger than the current count leaves the cart unchanged. |
| 7 | A swap requires a unique source. A missing idli cannot be replaced by removing a dosa. |
| 8 | Availability and price questions return live menu information and preserve the cart and revision. |
| 9 | Parse word counts, 2x and plate suffixes. Reject zero, excessive and fractional quantities. |
| 10 | “Make it mild” preserves the count and kitchen and looks for a milder match for the original dish. |
| 11 | “No spice” requires the catalogue’s zero-spice label. |
| 12 | Expose deleted dishes as removable IDs. Block checkout until they are gone and retain remaining valid lines. |
| 13 | MCP discovery publishes five edit variants. Swaps keep the original count by default. Remove supports explicit decrements. |
| 14 | Treat prior orders as a source of dish IDs. Refresh the menu and recheck availability, diet, timing and the requested quantity before offering a reorder. |
| 15 | An empty clear preserves an incompatible basket on hold for that city. |
| 16 | A city alternate spelling or surrounding whitespace resolves consistently at signup and search. Other delivery cities remain isolated. |
| 17 | Filter exact dish terms and food type before selecting the three examples per restaurant. Sweet Corner 85 now finds Chettinad Chicken. |
| 18 | Full IDs use the owner-scoped lookup. Short IDs filter the entire history before limiting results. Duplicate prefixes prompt for a full ID. |
| 19 | Ordinary status and tracking refer to the current city. Explicit order IDs can reference an owned order in another city, which the reply identifies. |
| 20 | “Less than 18 minutes” allows at most 17 whole minutes. “Within 18 minutes” includes 18. |
| 21 | Sort open kitchens first and honor price or ETA ranking for both restaurants and dishes. |
| 22 | Validate a complete order receipt or a second approval challenge. Reject total-only checkout responses. |
| 23 | Each displayed offer identifies a single eligible dish with its own price and ETA. Verify the pair across all six cities. |

## Order-specific limits

PostgreSQL stores explicit dietary disclosures, allergen exclusions and order budgets by diner and delivery city in `order_limits`. They apply across tabs, group additions to the host’s cart, restarts and direct checkout. They never edit the permanent profile. Removing the last dish keeps the limits in case the user is replacing unsafe food. Completing an order or explicitly clearing the cart ends that draft. To change only the order budget, try “change my budget to 600”. The permanent profile remains authoritative. The menu can only check the supplied labels.

The initial PostgreSQL migration includes this table. Back up the persistent database before deploying any schema change. The local test runs used disposable databases. No production deployment or live model call is part of this review.

## Reading the evaluation

The supplied offline evaluation still counts six unavailable requests as unmet. Intents 5, 15 and 29 require unavailable biryani matches, intent 6 names an absent kitchen, and 20 and 34 require dessert menus unavailable in those cities. See [the catalogue notes](catalogue.md) and [the supplied-intent results](evaluation.json). These checks cannot predict the organizer’s hidden cases, production load or every wording a live model may receive.
