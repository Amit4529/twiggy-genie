import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { chat } from "../src/http/chat.js";
import { message } from "./request.js";
import { meal } from "../src/agent/context.js";
import { parseRequest } from "../src/agent/language.js";
process.env.STREAM_DELAY = "0";
test("Swap, change quantity and require a fresh yes", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue({ city: "Bengaluru", diet: "veg", budget: 1500 });
  const say = (text) => message(h, token, text);
  const a = await say("Add spicy paneer");
  const b = await say("swap the paneer for something less spicy");
  assert.ok(b.preview.items[0].spice_level < a.preview.items[0].spice_level);
  assert.equal(b.preview.items.length, 1);
  assert.equal((await say("make it two")).preview.items[0].quantity, 2);
  assert.equal((await say("no")).kind, "stop");
  assert.equal((await say("yes")).kind, "clarify");
  assert.equal((await say("review cart")).kind, "preview");
  assert.equal((await say("yes")).kind, "ordered");
});
test("Follow-up quantities keep the stricter spoken budget", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue({ city: "Bengaluru", diet: "veg", budget: 1500 });
  const say = (text) => message(h, token, text);
  const first = await say("Ek dosa under 300");
  assert.ok(first.preview.total < 300);
  assert.equal((await say("make it ten")).kind, "refuse");
  assert.equal((await say("yes")).kind, "clarify");
  assert.equal(
    (await (await h.post("/api/tools/view_cart", {}, token)).json()).total,
    first.preview.total,
  );
});
test("A failed dish lookup preserves the previous budget without imposing its own cap", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  for (const budget of [undefined, 200]) {
    const token = await h.issue({
      city: "Bengaluru",
      diet: "nonveg",
      budget: 800,
    });
    const say = (text) => message(h, token, text);
    if (budget) await say("my budget is " + budget);
    await say("order of Chaumin under 200");
    const next = await say("order a veg dosa under 300");
    if (budget) {
      assert.equal(next.kind, "refuse");
      assert.equal(
        (await (await h.post("/api/tools/view_cart", {}, token)).json()).total,
        0,
      );
    } else {
      assert.equal(next.kind, "preview", next.text);
      assert.ok(next.preview.total < 300);
      assert.match(next.preview.items[0].name, /dosa/i);
    }
  }
});
test("Hinglish constraints, ingredient exclusions and time-aware recommendations", () => {
  const p = { allergens: [] };
  const plan = parseRequest(
    "mujhe do dosa chahiye 600 ke andar no peanuts and dairy",
    p,
  );
  assert.equal(plan.quantity, 2);
  assert.equal(plan.limit, 600);
  assert.deepEqual(plan.filters.exclude_allergens, ["peanut", "dairy"]);
  assert.equal(meal(new Date("2026-01-01T03:00:00Z")).name, "Breakfast");
  assert.equal(meal(new Date("2026-01-01T15:00:00Z")).name, "Dinner");
});
test("A semantic search is read-only and a model tool call cannot authorize checkout", async (t) => {
  const { withModel, answer } = await import("./model-fixture.js");
  const { say, h, requests, token } = await withModel(t, [
    answer({ dish: "dosa" }),
    Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: {
            tool_calls: [
              { function: { name: "place_order", arguments: "{}" } },
            ],
          },
        },
      ],
    }),
  ]);
  const a = await say("a South-style savoury crepe");
  assert.equal(a.kind, "options", a.text);
  assert.equal(a.engine, "groq");
  assert.ok(a.options.every((d) => /dosa/i.test(d.name)));
  assert.ok(!JSON.stringify(requests).includes(token));
  const b = await say("whatever you like");
  assert.equal(b.kind, "clarify");
  assert.equal(b.engine, "invalid");
  assert.equal(h.db.prepare("SELECT count(*) n FROM orders").get().n, 0);
});
