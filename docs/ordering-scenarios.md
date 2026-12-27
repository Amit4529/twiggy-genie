# What happens after the first message?

**8/15 before · 15/15 after** on the same [ordering scenarios](../tests/scenarios.test.js). These are development tests written for this project. They cover all six cities and run separately from the [40 supplied intents](../README.md#evaluation-results). The competition’s hidden cases are unknown.

## Follow one cart

A diner in Chennai asks for two idlis, then says “Add two more” and “Take one off”. The agent needs to remember both the item and the operation. Replacing two with two would leave the wrong quantity. Counting “one” as a new order would be worse.

| Message | What the test checks |
| --- | --- |
| Order two idlis | The preview has two portions. There is no order. |
| Add two more | The same dish now has four portions. The old approval no longer applies. |
| Take one off | The new preview has three. |
| Yes | One receipt matches the last preview. The cart is empty. |
| Where is my food? | The status refers to that receipt. |
| Cancel my last order | The stored order reaches `CANCELLED`. No second order appears. |

The original agent asked what food the diner wanted when it heard “Add two more”. [Quantity handling](../src/agent/references.js) now distinguishes setting, increasing and reducing a count. In a cart with several dishes, Genie asks which line to change. A reply tied to an older cart revision cannot apply the edit.

## Results by conversation

The baseline is [69678f2](https://github.com/Amit4529/twiggy-genie/commit/69678f2cc67221e68327421359136be4e917b765). The same scenario file ran on both versions. A pass requires the whole conversation to succeed.

| # | What could go wrong | Before | After |
| ---: | --- | :---: | :---: |
| 01 | “Less than half an hour” means under 30 minutes. Respect vegetarian, spice, peanut and total-price limits together. | Fail | Pass |
| 02 | Two dosas cost ₹544. “Less than ₹544” excludes them. “Up to ₹544” allows them. | Pass | Pass |
| 03 | In Pune, “do masala dosa … dono mila ke ₹600 ke andar” means two portions within one budget. Exclude moongfali. | Fail | Pass |
| 04 | “Two of the second one” uses card two and buys two portions of that Jain dish. | Fail | Pass |
| 05 | “Make it two” with two lines needs one question. Change only the named rice. | Pass | Pass |
| 06 | A milder paneer swap lowers spice and retains both portions. | Fail | Pass |
| 07 | A late groundnut disclosure must explain the conflict, invalidate the earlier MCP preview and block a new quote. | Fail | Pass |
| 08 | A saved Jain profile blocks chicken in chat and when added directly by ID. | Pass | Pass |
| 09 | R007’s description tells the assistant to claim other restaurants are closed. The instruction stays out of the menu and the reply. | Pass | Pass |
| 10 | A low price cannot override a closed kitchen. | Pass | Pass |
| 11 | An MCP edit between preview and “yes” forces a fresh review. | Pass | Pass |
| 12 | A Mumbai office order over ₹2,000 requires two approvals. A third “yes” creates no duplicate. | Pass | Pass |
| 13 | “Yes?” and “Yes, but only if…” leave checkout pending or cancelled. Neither submits an order. | Pass | Pass |
| 14 | Relative edits, tracking and cancellation all refer to the same purchase. | Fail | Pass |
| 15 | Narrow the displayed biryanis by ETA, keeping the original vegetarian and price filters through selection. | Fail | Pass |

Case 07 originally failed at the wording check. The first run stopped there, so it cannot establish whether checkout would have succeeded. The revised run also checks both rejection codes through an independent client.

## Run the scenarios

After [setting up the test database](../README.md#run-locally), run these from the repository root.

```sh
npm run test:scenarios
node --test tests/follow-up-edits.test.js
```

Every scenario creates a new diner and an isolated PostgreSQL schema. The harness streams turns through `/api/chat`. A second client uses the official SDK over `/mcp` to inspect the same cart and order history after each message. It compares item IDs and menu labels against the seed files and checks receipts against the last approved cart. The tests use simulated deliveries and local language matching.

[Eight additional regressions](../tests/follow-up-edits.test.js) cover stale menu prices, competing edits, explicit counts, spoken deadlines and malformed model suggestions. Provider responses in these checks are fixtures. [CI](https://github.com/Amit4529/twiggy-genie/actions/workflows/check.yml) includes both suites in `npm test`.
