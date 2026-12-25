import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { message } from "./request.js";
import { chat } from "../src/http/chat.js";
import { parseRequest } from "../src/agent/language.js";

process.env.STREAM_DELAY = "0";
async function diner(t, profile = {}) {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue({
    city: "Bengaluru",
    diet: "nonveg",
    budget: 500,
    ...profile,
  });
  return {
    say: (text) => message(h, token, text),
    cart: async () => (await h.post("/api/tools/view_cart", {}, token)).json(),
    orders: async () =>
      (await h.post("/api/tools/list_orders", {}, token)).json(),
  };
}
function readOnly(response) {
  assert.equal(response.preview, undefined);
  assert.ok(
    response.tools.every((t) =>
      ["view_cart", "search_restaurants", "get_menu"].includes(t),
    ),
    JSON.stringify(response),
  );
}

test("Chaumin under ₹200 cannot turn into the ₹184 paneer combo", async (t) => {
  const { say, cart, orders } = await diner(t);
  const initial = await cart();
  const result = await say("order of Chaumin under 200");
  assert.equal(result.kind, "refuse");
  assert.match(result.text, /chow mein under ₹200/i);
  assert.doesNotMatch(result.text, /paneer/i);
  assert.equal(result.options, undefined);
  readOnly(result);
  assert.deepEqual(await cart(), initial);
  assert.equal((await say("yes")).kind, "clarify");
  assert.deepEqual((await orders()).orders, []);
});

test("English, voice and Hinglish variants preserve both the dish and the cap", () => {
  for (const term of [
    "chow mein",
    "chowmein",
    "chow-men",
    "chowmin",
    "chowmenin",
    "chow mien",
    "chaumin",
    "chaumeen",
    "choumin",
    "चाउमीन",
  ]) {
    const parsed = parseRequest("add " + term + " under ₹200", {
      allergens: [],
    });
    assert.equal(parsed.filters.query, "chow mein", term);
    assert.equal(parsed.limit, 199);
    assert.equal(parsed.unresolved, "");
  }
});

test("Noodles are an optional substitute and require a selection before preview", async (t) => {
  const { say, cart, orders } = await diner(t);
  const result = await say("Add veg chowmenin under 250");
  assert.equal(result.kind, "options", result.text);
  readOnly(result);
  assert.ok(result.options.length);
  assert.ok(
    result.options.every(
      (i) => /noodles/i.test(i.name) && i.price < 250 && i.veg_type === "veg",
    ),
  );
  assert.equal((await cart()).total, 0);
  const selected = await say("add first");
  assert.equal(selected.kind, "preview", selected.text);
  assert.equal(selected.preview.items[0].id, result.options[0].id);
  assert.equal(selected.preview.total, 228);
  assert.deepEqual((await orders()).orders, []);
});

test("A different noodle dish must still match diet, allergies, protein and quantity", async (t) => {
  const { say, cart } = await diner(t);
  for (const text of [
    "chicken chow mein under 500",
    "two chowmein under 300",
    "chow mein under 500 no soy",
    "jain chowmein under 500",
    "order noodles under 200",
  ]) {
    const response = await say(text);
    readOnly(response);
    assert.equal(response.options, undefined, text);
  }
  assert.equal((await cart()).total, 0);
});

test("Unknown or partially understood dishes never reduce to a filter or ingredient", async (t) => {
  const { say, cart } = await diner(t);
  for (const text of [
    "order paneer momos under 200",
    "order chauminnnn under 200",
    "get me a spicy burrito under 350",
    "add ramen in 30 minutes",
    "order veg shawarma",
    "add falafel under 250",
    "order under 200",
  ]) {
    const result = await say(text);
    readOnly(result);
    assert.ok(["clarify", "refuse", "options"].includes(result.kind), text);
  }
  assert.deepEqual((await cart()).items, []);
});

test("A failed correction cannot change or approve an earlier preview", async (t) => {
  const { say, cart, orders } = await diner(t);
  assert.equal((await say("add kadai paneer under 200")).kind, "preview");
  const before = await cart();
  for (const text of [
    "order of Chaumin under 200",
    "add another chowmein",
    "replace the paneer with chow mein",
    "swap paneer for momos",
  ]) {
    const result = await say(text);
    readOnly(result);
    assert.deepEqual(await cart(), before);
    assert.equal((await say("yes")).kind, "clarify");
  }
  assert.deepEqual((await orders()).orders, []);
});

test("A new request invalidates previous dish choices", async (t) => {
  const { say, cart } = await diner(t);
  assert.equal((await say("show me paneer")).kind, "options");
  readOnly(await say("order of Chaumin under 200"));
  readOnly(await say("add first"));
  assert.equal((await cart()).items.length, 0);
});

test("Open-ended choices and exact menu names still work", async (t) => {
  const { say } = await diner(t);
  const result = await say("Order something spicy under 300");
  assert.equal(result.kind, "preview", result.text);
  assert.ok(result.preview.total < 300);
  await say("clear cart");
  const second = await say("Order Veg Hakka Noodles under ₹250");
  assert.equal(second.kind, "preview", second.text);
  assert.match(second.preview.items[0].name, /Veg Hakka Noodles/);
});
