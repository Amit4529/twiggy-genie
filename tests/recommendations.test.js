import test from "node:test";
import assert from "node:assert/strict";
import { withModel, answer } from "./model-fixture.js";
import { chat } from "../src/http/chat.js";
import { profile as schema } from "../src/profile.js";
import { cities } from "../src/geo.js";
import { search, menu } from "../src/catalog.js";
import { launch } from "./harness.js";
import { message } from "./request.js";
process.env.STREAM_DELAY = "0";

const profile = {
  city: "Delhi",
  address: "Delhi centre",
  diet: "veg",
  allergens: ["egg"],
  budget: 500,
};
const request =
  "hey Jini I am hungry I am thinking to eat some spicy can you order for me";
async function diner(t, responses = []) {
  const agent = await withModel(t, responses, profile);
  const original = await agent.tool("add_to_cart", { dish_id: "D0362" });
  assert.equal(original.total, 395);
  return { ...agent, original };
}

function alternatives(a) {
  assert.equal(a.kind, "options", a.text);
  assert.equal(a.text, a.stream);
  assert.match(a.text, /Spice Kitchen 15/);
  assert.match(a.text, /₹105/);
  assert.match(a.text, /₹500/);
  assert.match(a.text, /replace/i);
  assert.equal(a.options.length, 3);
  for (const d of a.options) {
    assert.ok(d.requiresReplacement);
    assert.equal(d.veg_type, "veg");
    assert.ok(d.spice_level >= 4 && d.price <= 500);
    assert.ok(!d.allergens.includes("egg"));
    assert.notEqual(d.restaurant_id, "R015");
  }
  assert.ok(
    !a.tools.some((x) =>
      ["add_to_cart", "edit_cart", "place_order"].includes(x),
    ),
  );
}

test("Delhi spicy request shows replacements, preserves the selected quote through questions and requires separate checkout", async (t) => {
  const { say, tool, original, requests } = await diner(t);
  const a = await say(request);
  alternatives(a);
  assert.equal(requests.length, 0);
  assert.deepEqual(await tool("view_cart"), original);
  const why = await say("why can't you just add it?");
  assert.match(why.text, /one restaurant/i);
  const cheapest = await say("which is cheapest?");
  assert.equal(
    cheapest.options[0].price,
    Math.min(...a.options.map((d) => d.price)),
  );
  const detail = await say("how spicy is the first one?");
  assert.ok(detail.options[0].requiresReplacement);
  assert.match(detail.text, /replace/i);
  const proposed = await say("add first");
  assert.equal(proposed.kind, "switch", proposed.text);
  assert.ok(proposed.text.includes(cheapest.options[0].name));
  assert.deepEqual(await tool("view_cart"), original);
  const reviewed = await say("replace cart");
  assert.equal(reviewed.kind, "preview", reviewed.text);
  assert.equal(reviewed.preview.items[0].id, cheapest.options[0].id);
  assert.equal(reviewed.preview.total, cheapest.options[0].price);
  assert.deepEqual((await tool("list_orders")).orders, []);
  assert.equal((await say("yes")).kind, "ordered");
});

test("A model's generic spice phrase cannot become a literal menu item", async (t) => {
  const { say, tool, original, requests } = await diner(t, [
    answer({ dish: "something spicy", spice: "hot" }),
  ]);
  alternatives(await say("I fancy a fiery meal"));
  assert.equal(requests.length, 1);
  assert.equal((await say("add second")).kind, "switch");
  assert.equal((await say("keep cart")).kind, "stop");
  assert.equal((await say("yes")).kind, "clarify");
  assert.deepEqual(await tool("view_cart"), original);
});

test("An expired list cannot replace another device's edits", async (t) => {
  const { say, tool, original } = await diner(t);
  alternatives(await say(request));
  await tool("edit_cart", { mode: "clear", revision: original.revision });
  const stale = await say("add first");
  assert.equal(stale.kind, "clarify");
  assert.match(stale.text, /changed/);
  assert.deepEqual((await tool("view_cart")).items, []);
});

test("Budget, quantity, spice and exclusions survive a replacement from the same restaurant", async (t) => {
  const { say, tool, original } = await diner(t);
  const a = await say("show veg thali from Spice Kitchen 15");
  assert.equal(a.kind, "options", a.text);
  assert.ok(
    a.options.every(
      (d) =>
        d.requiresReplacement && d.restaurant_id === "R015" && d.price <= 500,
    ),
  );
  assert.equal((await say("add first")).kind, "switch");
  await say("no");
  assert.deepEqual(await tool("view_cart"), original);
  const two = await say("show two portions of spicy food under 250");
  assert.equal(two.kind, "options", two.text);
  assert.ok(
    two.options.every(
      (d) =>
        d.requiresReplacement &&
        2 * d.price < 250 &&
        d.spice_level >= 4 &&
        !d.allergens.includes("egg"),
    ),
  );
  assert.equal((await say("second")).kind, "switch");
  const review = await say("replace cart");
  assert.equal(review.preview.items[0].quantity, 2);
  assert.equal(review.preview.total, 2 * two.options[1].price);
});

test("Unattainable time and price requests explain the concrete constraint without offering an invalid order", async (t) => {
  const { say, tool } = await withModel(t, [], profile);
  const deadline = await say("show something spicy within 5 minutes");
  assert.equal(deadline.kind, "refuse");
  assert.match(deadline.text, /5 min/);
  assert.match(deadline.text, /fastest/i);
  assert.equal(deadline.options, undefined);
  const cheap = await say("show spicy food under 50");
  assert.equal(cheap.kind, "refuse");
  assert.match(cheap.text, /₹49|under ₹50/);
  assert.match(cheap.text, /₹92/);
  assert.equal(cheap.options, undefined);
  assert.deepEqual((await tool("view_cart")).items, []);
});

test("Spice levels can be explained and filtered without inventing a portion count or a food name", async (t) => {
  const { say, tool, requests } = await withModel(t, [], profile);
  assert.match((await say("what does spicy mean?")).text, /4–5/);
  for (const level of [0, 1, 2, 3, 4, 5]) {
    const r = await say("show food with spice level " + level + "/5");
    assert.equal(r.kind, "options", r.text);
    assert.ok(r.options.every((d) => d.spice_level === level && !d.portions));
  }
  assert.equal(requests.length, 0);
  for (const text of [
    "show food with spice level 6",
    "order something with spice level 5 and spice level 2",
    "order something with no spice and spice level 4",
  ])
    assert.equal((await say(text)).kind, "clarify");
  assert.equal((await tool("view_cart")).total, 0);
});

test("Broad requests lead to a concrete suggestion or one clarifying question offline", async (t) => {
  const { say, tool, requests } = await withModel(t, [], profile);
  assert.equal((await say("Hey Jini, I'm hungry")).kind, "clarify");
  for (const q of ["what can I eat?", "what do you recommend?", request]) {
    const r = await say(q);
    assert.equal(r.kind, "options", r.text);
    assert.ok(
      r.options.length &&
        r.options.every(
          (d) =>
            !d.requiresReplacement &&
            d.price <= 500 &&
            !d.allergens.includes("egg"),
        ),
    );
  }
  assert.equal(requests.length, 0);
  assert.equal((await tool("view_cart")).total, 0);
});

test("A named selection after an ambiguous yes keeps the exact card and price", async (t) => {
  const { say, tool, original } = await diner(t);
  const r = await say(request);
  alternatives(r);
  assert.equal(new Set(r.options.map((i) => i.name)).size, 3);
  const yes = await say("yes");
  assert.equal(yes.kind, "clarify");
  assert.deepEqual(yes.options, r.options);
  const d = r.options[1];
  const response = await say("go with " + d.name);
  assert.equal(response.kind, "switch", response.text);
  assert.ok(response.text.includes(d.source));
  assert.ok(response.text.includes("₹" + d.price));
  assert.deepEqual(await tool("view_cart"), original);
});

test("No silent widening for a named restaurant, an off-city restaurant or a dietary conflict", async (t) => {
  const { say, tool, original } = await diner(t);
  for (const [q, reason] of [
    ["show spicy food from Spice Kitchen 15", /Spice Kitchen 15/],
    ["show food from Chaat House 49", /Bengaluru.*Delhi/],
    ["show nonveg food", /conflict.*veg/],
    ["show something spicy under 10", /₹9/],
  ]) {
    const r = await say(q);
    assert.equal(r.kind, "refuse", r.text);
    assert.match(r.text, reason);
    assert.ok(!r.options && !r.preview);
  }
  assert.deepEqual(await tool("view_cart"), original);
});

test("New allergy and ETA apply even when the old order conflicts. Approved replacement alone is previewed", async (t) => {
  const { say, tool, original } = await diner(t);
  const r = await say(
    "show spicy food without dairy or peanuts within 30 minutes",
  );
  assert.equal(r.kind, "options", r.text);
  assert.ok(
    r.options.every(
      (d) =>
        d.requiresReplacement &&
        d.eta_minutes <= 30 &&
        d.spice_level >= 4 &&
        d.allergens.every((a) => !["dairy", "peanut", "egg"].includes(a)),
    ),
  );
  assert.equal((await say("add first")).kind, "switch");
  assert.deepEqual(await tool("view_cart"), original);
  const review = await say("replace cart");
  assert.equal(review.kind, "preview", review.text);
  assert.equal(review.preview.items[0].id, r.options[0].id);
  assert.deepEqual((await tool("list_orders")).orders, []);
});

test("When an add-on fits at the current kitchen, keep the existing order", async (t) => {
  const { say, tool } = await withModel(t, [], { ...profile, budget: 1200 });
  await tool("add_to_cart", { dish_id: "D0362" });
  const a = await say("show veg thali");
  assert.equal(a.kind, "options", a.text);
  assert.ok(
    a.options.every(
      (d) => !d.requiresReplacement && d.restaurant_id === "R015",
    ),
  );
  assert.equal(a.tools.filter((t) => t === "search_restaurants").length, 1);
  const b = await say("add first");
  assert.equal(b.kind, "preview", b.text);
  assert.equal(b.preview.total, 395 + a.options[0].price);
});

test("A declined browse cap leaves the original cart usable. A personal budget still binds checkout", async (t) => {
  const { say, original, tool } = await diner(t);
  const options = await say("show me spicy food under 150");
  assert.ok(
    options.options.every((d) => d.price < 150 && d.requiresReplacement),
  );
  assert.equal((await say("keep cart")).kind, "stop");
  const held = await say("review cart");
  assert.equal(held.kind, "preview", held.text);
  assert.equal(held.preview.total, 395);
  await say("my budget is 150");
  const declined = await say("review cart");
  assert.equal(declined.kind, "refuse");
  assert.match(declined.text, /₹395.*₹150/);
  assert.deepEqual(await tool("view_cart"), original);
  assert.deepEqual((await tool("list_orders")).orders, []);
});

test("Spoken spice preferences and polite recommendations stay read-only with no model", async (t) => {
  const { say, tool, requests } = await withModel(t, [], profile);
  for (const [q, low, high] of [
    [
      "I'm craving something fiery with a serious kick, what would you recommend?",
      4,
      5,
    ],
    ["I feel like having something spicy, what would you recommend?", 4, 5],
    ["Please suggest something extra spicy", 5, 5],
    ["Suggest something medium spicy", 3, 3],
    ["Please recommend something not too spicy", 0, 2],
    ["Show me something with no spice", 0, 0],
  ]) {
    const a = await say(q);
    assert.equal(a.kind, "options", a.text);
    assert.ok(
      a.options.length &&
        a.options.every((d) => d.spice_level >= low && d.spice_level <= high),
      q,
    );
  }
  assert.equal(requests.length, 0);
  assert.equal((await tool("view_cart")).total, 0);
});

test("A spice or replacement question stays grounded in the visible cards and receipt", async (t) => {
  const { say, original, tool } = await diner(t);
  const a = await say(request);
  const levels = await say("what's the spice level?");
  assert.deepEqual(levels.options, a.options);
  const d = a.options[0];
  await say("add first");
  assert.match((await say("why are you replacing it?")).text, /one restaurant/);
  const details = await say("what is its spice level?");
  assert.equal(details.kind, "switch");
  assert.ok(details.text.includes("spice " + d.spice_level + "/5"));
  assert.deepEqual(await tool("view_cart"), original);
  await say("replace cart");
  const receipt = await say("what's the spice level?");
  assert.equal(receipt.kind, "preview");
  assert.equal(receipt.preview.items[0].id, d.id);
  assert.deepEqual((await tool("list_orders")).orders, []);
});

test("An edited menu invalidates both a card and a replacement proposal", async (t) => {
  const { say, h, original, tool } = await diner(t);
  const a = await say(request);
  await h.db.run(
    "UPDATE dishes SET price=price+1 WHERE id=$1",
    a.options[0].id,
  );
  assert.equal((await say("add first")).kind, "refuse");
  const b = await say(request);
  assert.equal((await say("add second")).kind, "switch");
  await h.db.run(
    "UPDATE dishes SET spice_level=1 WHERE id=$1",
    b.options[1].id,
  );
  assert.equal((await say("replace cart")).kind, "refuse");
  assert.deepEqual(await tool("view_cart"), original);
  assert.deepEqual((await tool("list_orders")).orders, []);
});

test("All six cities and four diets agree with the full menus on additions, replacements and refusals", async (t) => {
  const h = await launch(chat);
  t.after(h.close);

  const outcomes = new Set();
  for (const city of Object.keys(cities)) {
    for (const diet of ["veg", "nonveg", "eggetarian", "jain"]) {
      const name = city + " " + diet;
      const p = schema.parse({ city, diet, budget: 500, allergens: ["egg"] });
      const seed = (await search(h.db, p, {})).restaurants[0].offer;
      const token = await h.issue(p);
      const tool = async (n, args = {}) =>
        (await h.post("/api/tools/" + n, args, token)).json();
      const cart = await tool("add_to_cart", { dish_id: seed.dish_id });
      assert.ok(cart.items.length, name);
      // Check every open menu independently of the ranked search's three-card limit.
      const kitchens = await h.db.all(
        "SELECT id FROM restaurants WHERE city=$1 AND is_open=1",
        city,
      );
      const spicy = (
        await Promise.all(kitchens.map((r) => menu(h.db, r.id, p)))
      )
        .flatMap((k) => k.dishes)
        .filter((d) => d.price <= p.budget && d.spice_level >= 4);
      const additions = spicy.filter(
        (d) =>
          d.restaurant_id === cart.restaurant.id &&
          d.price + cart.total <= p.budget,
      );
      const matches = additions.length ? additions : spicy;
      const response = await message(h, token, request);
      assert.deepEqual(await tool("view_cart"), cart, name);
      if (!matches.length) {
        outcomes.add("unavailable");
        assert.equal(response.kind, "refuse", name);
        assert.ok(!response.options && response.text.includes(city), name);
        continue;
      }
      outcomes.add(additions.length ? "add" : "replace");
      assert.equal(response.kind, "options", name);
      assert.ok(response.options.length > 0, name);
      for (const item of response.options) {
        assert.equal(!!item.requiresReplacement, additions.length === 0, name);
        assert.ok(
          matches.some(
            (d) =>
              d.id === item.id &&
              d.price === item.price &&
              d.eta_minutes === item.eta_minutes,
          ),
          name,
        );
      }
    }
  }
  assert.equal(outcomes.size, 3);
});
