import test from "node:test";
import assert from "node:assert/strict";
import { answer, withModel } from "./model-fixture.js";
import { parseRequest } from "../src/agent/language.js";

process.env.STREAM_DELAY = "0";

test("The answer to which line sets a quantity rather than adding one", async (t) => {
  const { say, tool } = await withModel(t, [], { budget: 2000 });
  await tool("add_to_cart", { dish_id: "D1201", quantity: 3 });
  await tool("add_to_cart", { dish_id: "D1205" });
  const question = await say("Make it two");
  assert.equal(question.kind, "clarify");
  assert.match(question.text, /jeera rice/i);
  const result = await say("The jeera rice, please");
  assert.equal(result.kind, "preview", result.text);
  const rice = result.preview.items.find((d) => d.id === "D1201");
  assert.equal(rice.quantity, 2);
  assert.equal(result.preview.items.find((d) => d.id === "D1205").quantity, 1);
  assert.equal((await tool("list_orders")).orders.length, 0);
});

test("An edit in another tab invalidates a line question and a preview reference", async (t) => {
  const { say, tool } = await withModel(t, [], { budget: 2000 });
  await tool("add_to_cart", { dish_id: "D1201" });
  await tool("add_to_cart", { dish_id: "D1205" });
  assert.equal((await say("Add two more")).kind, "clarify");
  await tool("edit_cart", { mode: "remove", dish_id: "D1205" });
  assert.match((await say("Jeera rice")).text, /cart changed/i);
  assert.equal((await say("Review cart")).kind, "preview");
  await tool("edit_cart", { mode: "set", dish_id: "D1201", quantity: 3 });
  const before = await tool("view_cart");
  assert.match((await say("Take one off")).text, /cart changed/i);
  assert.deepEqual(await tool("view_cart"), before);
});

test("A question, a rupee sign and an out-of-range count cannot select a card", async (t) => {
  const { say, tool } = await withModel(t, []);
  for (const prompt of [
    "Add ₹2",
    "Add the first one?",
    "Take 100 of the first one",
    "zero of the second one",
  ]) {
    const choices = await say("Show me masala dosas");
    assert.ok(choices.options?.length >= 2, prompt + " · " + choices.text);
    const result = await say(prompt);
    assert.equal(result.kind, "clarify", prompt);
    assert.equal((await tool("view_cart")).total, 0);
  }
});

test("The original spending limit covers all portions of a displayed option", async (t) => {
  const { say, tool } = await withModel(t, []);
  const { options } = await say("Show me masala dosas under ₹300");
  const portions = Math.floor(299 / options[0].price) + 1;
  const result = await say(
    "Give me " + portions + " portions of the first one",
  );
  assert.equal(result.kind, "refuse", result.text);
  assert.equal((await tool("view_cart")).total, 0);
});

test("An expired menu price cannot be republished by a card filter", async (t) => {
  const { say, tool, h } = await withModel(t, []);
  const { options } = await say("Show me masala dosas");
  await h.db.run("UPDATE dishes SET price=price+10 WHERE id=$1", options[0].id);
  const result = await say("Only the ones that arrive within 60 minutes");
  assert.equal(result.kind, "clarify", result.text);
  assert.match(result.text, /menu changed/i);
  assert.equal((await tool("view_cart")).total, 0);
});

test("A provider proposing five cannot enlarge an explicit one during discovery or editing", async (t) => {
  const { say, requests, tool } = await withModel(
    t,
    [
      answer({ dish: "dosa", portions: 5 }),
      answer({ intent: "quantity", portions: 5 }),
    ],
    { budget: 2500 },
  );
  const result = await say("I want one crispy fermented crepe");
  assert.equal(result.kind, "options", result.text);
  const selected = await say("Add the first one");
  assert.equal(selected.preview.items[0].quantity, 1);
  const offer = await say("My roommate is away so we'll need one portion.");
  assert.deepEqual(offer.prompts, ["Make it 1", "No"]);
  assert.equal(requests.length, 2);
  assert.equal((await tool("view_cart")).items[0].quantity, 1);
});

test("A model response with two questions becomes a single useful clarification", async (t) => {
  const { say, requests, tool } = await withModel(t, [
    answer({ intent: "clarify", reply: "Pizza? Or a dosa?" }),
  ]);
  const result = await say("I haven't decided what would hit the spot");
  assert.equal(requests.length, 1);
  assert.equal(result.kind, "clarify");
  assert.equal(result.text.split("?").length, 2);
  assert.equal((await tool("view_cart")).total, 0);
});

test("Spoken deadlines retain strict and inclusive boundaries without changing price or count", () => {
  for (const [phrase, eta] of [
    ["in under a quarter of an hour", 14],
    ["within half an hour", 30],
    ["in less than forty-five minutes", 44],
    ["within an hour", 60],
  ]) {
    const p = parseRequest("Order two dosas under ₹600 " + phrase, {
      allergens: [],
    });
    assert.equal(p.filters.max_eta_minutes, eta, phrase);
    assert.equal(p.limit, 599, phrase);
    assert.equal(p.quantity, 2, phrase);
  }
});
