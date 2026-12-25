import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withModel, answer } from "./model-fixture.js";
process.env.STREAM_DELAY = "0";

async function diner(t) {
  const a = await withModel(t, [], {
    city: "Bengaluru",
    budget: 500,
    diet: "nonveg",
    address: "Bengaluru centre",
  });
  const original = await a.tool("add_to_cart", { dish_id: "D1216" });
  assert.equal(original.total, 184);
  const proposal = await a.say("order chilli paneer");
  assert.equal(proposal.kind, "switch");
  return { ...a, original };
}
function receipt(a) {
  assert.equal(a.kind, "preview", a.text);
  assert.equal(a.preview.restaurant.name, "Dragon Hub 67");
  assert.equal(a.preview.total, 409);
  assert.equal(a.preview.address, "Bengaluru centre");
  assert.equal(a.preview.items.length, 1);
  assert.equal(a.preview.items[0].name, "Chilli Paneer");
  assert.ok(a.preview.eta_minutes > 0);
  assert.equal(a.preview.confirmation_id, undefined);
  assert.equal(a.text, a.stream);
  assert.ok(!a.tools.includes("place_order"));
}
test("Chilli Paneer approval shows the receipt, checks real status and submits only once", async (t) => {
  const { say, tool, requests } = await diner(t);
  const a = await say("ok order it");
  receipt(a);
  assert.ok(a.tools.includes("preview_order"));
  assert.ok(a.tools.includes("edit_cart"));
  for (const q of [
    "did you order for me",
    "Have you placed my order?",
    "did it go through?",
    "is my order confirmed?",
    "was the order placed?",
    "order ho gaya?",
  ]) {
    const status = await say(q);
    receipt(status);
    assert.match(status.text, /hasn’t been ordered/);
    assert.ok(status.tools.includes("list_orders"));
    assert.ok(!status.tools.includes("preview_order"));
    assert.doesNotMatch(status.text, /\p{Script=Devanagari}/u);
  }
  for (const q of ["ok", "order it", "yes?", "how much is it?", "is it spicy?"])
    receipt(await say(q));
  assert.deepEqual((await tool("list_orders")).orders, []);
  const placed = await say("yes, confirm");
  assert.equal(placed.kind, "ordered");
  assert.equal((await say("yes")).kind, "clarify");
  const status = await say("did you order for me");
  assert.equal(status.order.order_id, placed.order.order_id);
  assert.ok(status.tools.includes("track_order"));
  assert.match(status.text, /409/);
  assert.equal((await tool("list_orders")).orders.length, 1);
  await tool("add_to_cart", { dish_id: "D1216" });
  const next = await say("did you order that?");
  assert.match(
    next.text,
    /latest order.*409.*current cart hasn’t been ordered.*184/,
  );
  assert.equal((await say("yes")).kind, "clarify");
  assert.equal(requests.length, 0);
});

for (const phrase of [
  "okay, order it!",
  "ok order it for me",
  "go ahead with that",
  "yes, please order it",
  "yes switch",
  "ok, replace it",
  "order kardo",
  "sure",
  "go ahead",
  "ok do it",
]) {
  test("Switch approval only previews — " + phrase, async (t) => {
    const { say, tool, requests } = await diner(t);
    receipt(await say(phrase));
    assert.equal((await tool("list_orders")).orders.length, 0);
    assert.equal(requests.length, 0);
  });
}
for (const phrase of [
  "no switch",
  "don't switch",
  "no, don't replace it",
  "don’t order it",
  "keep cart",
  "yes if under 400",
  "yes but make it two",
  "ok but no peanuts",
  "yes, order it but no dairy",
  "swap it",
]) {
  test(
    "A negative or incomplete change keeps the current cart — " + phrase,
    async (t) => {
      const { say, tool, original } = await diner(t);
      const r = await say(phrase);
      assert.ok(["stop", "clarify"].includes(r.kind), r.text);
      assert.deepEqual(await tool("view_cart"), original);
      assert.equal((await say("yes")).kind, "clarify");
      assert.deepEqual((await tool("list_orders")).orders, []);
    },
  );
}
test("Read-only questions preserve a switch and cannot approve it", async (t) => {
  const { say, tool, original, requests } = await diner(t);
  for (const q of [
    "did you order it?",
    "how much is it?",
    "is it spicy?",
    "what allergens?",
    "what’s the total?",
    "can you order it?",
    "yes?",
  ]) {
    const a = await say(q);
    assert.equal(a.kind, "switch", a.text);
    assert.match(a.text, /Chilli Paneer.*409/);
    if (q === "is it spicy?") assert.match(a.text, /spice 4\/5/);
    assert.deepEqual(await tool("view_cart"), original);
  }
  const cart = await say("what’s in my cart?");
  assert.match(cart.text, /Kadai Paneer.*Chilli Paneer/);
  receipt(await say("ok order it"));
  assert.equal(requests.length, 0);
});
test("Multiple alternatives need an explicit dish, even when the customer says order it", async (t) => {
  const { say, tool } = await withModel(t, [answer({ dish: "dosa" })]);
  const choices = await say("Show me dosa");
  assert.ok(choices.options.length > 1);
  assert.deepEqual((await say("order it")).options, choices.options);
  assert.equal((await tool("view_cart")).total, 0);
  const a = await say("add second");
  assert.equal(a.preview.items[0].id, choices.options[1].id);
});
test("Replacing a menu price during a proposal invalidates the offer", async (t) => {
  const { say, h, tool, original } = await diner(t);
  await h.db.run("UPDATE dishes SET price=price+10 WHERE name='Chilli Paneer'");
  const refused = await say("ok order it");
  assert.equal(refused.kind, "refuse");
  assert.deepEqual(await tool("view_cart"), original);
});
test("Cart edits and expired previews cannot become orders through a status question", async (t) => {
  const { say, tool, h } = await diner(t);
  receipt(await say("ok order it"));
  await tool("edit_cart", { mode: "clear" });
  await tool("add_to_cart", { dish_id: "D1216" });
  assert.equal((await say("did you order it")).preview, undefined);
  assert.equal((await say("yes")).kind, "clarify");
  await say("review cart");
  await h.db.run("UPDATE previews SET expires=0");
  const expired = await say("yes");
  assert.equal(expired.code, "CONFIRMATION");
  assert.equal((await tool("list_orders")).orders.length, 0);
});
test("Order questions after the first high-value approval keep the second challenge", async (t) => {
  const { say, tool } = await withModel(t, [], {
    budget: 10000,
    city: "Mumbai",
  });
  const preview = await say("order 15 paneer biryanis");
  assert.ok(preview.preview.total > 2000);
  for (const text of [
    "yes",
    "did you order for me",
    "ok",
    "what's the total?",
  ]) {
    const extra = await say(text);
    assert.equal(extra.kind, "extra", extra.text);
    assert.deepEqual(extra.preview, preview.preview);
    assert.equal((await tool("list_orders")).orders.length, 0);
  }
  assert.equal((await say("confirm")).kind, "ordered");
});
test("English social and clarification turns reject language drift and empty promises", async (t) => {
  const replies = [
    "मैंने अभी कोई ऑर्डर नहीं किया है।",
    "Kya khaana pasand karoge?",
    "Sure, I’ll help you with that!",
    "I'll take care of that.",
    "Working on it!",
  ];
  const { say, requests } = await withModel(t, [
    ...replies.map((reply) => answer({ intent: "social", reply })),
    answer({ intent: "clarify", reply: "आपको क्या पसंद है?" }),
    answer({ intent: "social", reply: "Kya khaana pasand karoge?" }),
  ]);
  for (const reply of [...replies, "Hindi question"]) {
    const a = await say("I'm a bit confused, could you help?");
    assert.equal(a.kind, "clarify", reply);
    assert.doesNotMatch(a.text, /\p{Script=Devanagari}|pasand|I’ll|Working/iu);
    assert.match(a.text, /\?$/);
  }
  const other = await say("kuch baat karein?");
  assert.equal(other.kind, "chat");
  assert.match(other.text, /pasand/);
  assert.equal(requests.length, 7);
});
for (const text of [
  "make it two",
  "double it",
  "one more",
  "change that to 2",
]) {
  test(
    "A quantity follow-up prices the proposed dish, preserving the old cart — " +
      text,
    async (t) => {
      const { say, tool, original } = await diner(t);
      const change = await say(text);
      assert.equal(change.kind, "refuse", change.text);
      assert.match(change.text, /2 × Chilli Paneer.*818.*500/);
      assert.deepEqual(await tool("view_cart"), original);
      assert.equal((await say("yes")).kind, "clarify");
    },
  );
}
test("An affordable proposed quantity still needs replacement approval before checkout", async (t) => {
  const { say, tool } = await withModel(t, [], {
    diet: "nonveg",
    budget: 1000,
  });
  const before = await tool("add_to_cart", { dish_id: "D1216" });
  assert.equal((await say("order chilli paneer")).kind, "switch");
  const repriced = await say("make it two");
  assert.equal(repriced.kind, "switch", repriced.text);
  assert.match(repriced.text, /2 × Chilli Paneer.*818/);
  assert.deepEqual(await tool("view_cart"), before);
  const a = await say("ok order it");
  assert.equal(a.preview.total, 818);
  assert.equal(a.preview.items[0].quantity, 2);
  assert.deepEqual((await tool("list_orders")).orders, []);
});
test("A manual preview supersedes a chat receipt without changing the revision", async (t) => {
  const { say, tool } = await diner(t);
  receipt(await say("ok order it"));
  const manual = await tool("preview_order");
  const status = await say("has my order been placed?");
  assert.equal(status.preview, undefined);
  assert.deepEqual(status.prompts, ["Review cart"]);
  assert.equal((await say("yes")).kind, "clarify");
  assert.equal((await tool("list_orders")).orders.length, 0);
  assert.equal(
    (await tool("place_order", { confirmation_id: manual.confirmation_id }))
      .status,
    "PLACED",
  );
});
test("Placing an existing cart by voice still needs a preview and an explicit yes", async (t) => {
  const { say, tool } = await withModel(t, []);
  await tool("add_to_cart", { dish_id: "D1216" });
  const first = await say("please place my order");
  assert.equal(first.kind, "preview");
  assert.equal(first.preview.total, 184);
  assert.equal((await tool("list_orders")).orders.length, 0);
  assert.equal((await say("yes")).kind, "ordered");
});
test("A separate tab or fresh page cannot confirm another tab’s question", async (t) => {
  const { h, token, tool } = await withModel(t, []);
  async function ask(conversationId, text) {
    const res = await h.post("/api/chat", { conversationId, text }, token);
    return JSON.parse((await res.text()).trim().split("\n").at(-1)).result;
  }
  const first = randomUUID(),
    other = randomUUID();
  assert.equal((await ask(first, "order dosa")).kind, "preview");
  assert.equal((await ask(other, "yes")).kind, "clarify");
  assert.equal((await tool("list_orders")).orders.length, 0);
  assert.equal((await ask(first, "yes")).kind, "ordered");
});

test("A stale switch or review response cannot approve a different browser question", async (t) => {
  const { h, token, tool } = await withModel(t, [], {
    city: "Bengaluru",
    diet: "nonveg",
    budget: 3000,
  });
  const conversationId = randomUUID();
  const question = async (text, reviewId) => {
    const response = await h.post(
      "/api/chat",
      { conversationId, text, reviewId },
      token,
    );
    assert.equal(response.status, 200);
    return JSON.parse((await response.text()).trim().split("\n").at(-1)).result;
  };
  const old = await tool("add_to_cart", { dish_id: "D1216" });
  const offer = await question("order chilli paneer", null);
  assert.equal(offer.kind, "switch");
  const again = await question("ok order it");
  assert.equal(again.kind, "switch");
  assert.notEqual(offer.reviewId, again.reviewId);
  assert.deepEqual(await tool("view_cart"), old);
  const preview = await question("replace cart", again.reviewId);
  assert.equal(preview.kind, "preview");
  assert.equal((await question("yes", offer.reviewId)).kind, "preview");
  assert.equal((await question("yes", null)).kind, "preview");
  assert.deepEqual((await tool("list_orders")).orders, []);
  await tool("edit_cart", { mode: "clear" });
  await tool("add_to_cart", { dish_id: "D1216", quantity: 12 });
  const bill = await question("review cart", null);
  assert.equal(bill.preview.total, 2208);
  const extra = await question("yes", bill.reviewId);
  assert.equal(extra.kind, "extra");
  assert.notEqual(extra.reviewId, bill.reviewId);
  const repeated = await question("yes", bill.reviewId);
  assert.equal(repeated.kind, "extra");
  assert.deepEqual((await tool("list_orders")).orders, []);
  assert.equal((await question("yes", repeated.reviewId)).kind, "ordered");
  assert.equal((await tool("list_orders")).orders.length, 1);
});
