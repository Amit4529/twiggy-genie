// Rehearse the README through the public HTTP contract on a disposable database.
// No server secrets, model credentials or live orders are required.
import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { message } from "./request.js";
import { chat } from "../src/http/chat.js";
import { connect, callTool } from "../src/mcp/client.js";
import intents from "../data/intents.json" with { type: "json" };

process.env.STREAM_DELAY = "0";
const diner = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

async function session(t) {
  const h = await launch(chat);
  const clients = [];
  t.after(async () => {
    try {
      await Promise.all(clients.map((c) => c.close()));
    } finally {
      await h.close();
    }
  });
  return async (profile = diner) => {
    const token = await h.issue(profile);
    const client = await connect(h.base + "/mcp", token);
    clients.push(client);
    return {
      call: (name, args) => callTool(client, name, args),
      say: (text) => message(h, token, text),
    };
  };
}

test("Genie and an independent MCP client see the same ₹272 preview and budget refusal", async (t) => {
  const open = await session(t);
  const { say, call } = await open();
  const first = await say(intents.find((i) => i.id === 1).text);
  assert.equal(first.kind, "preview");
  assert.equal(first.stream, first.text);
  assert.ok(first.tools.includes("preview_order"));
  assert.ok(!first.tools.includes("place_order"));
  const cart = await call("view_cart");
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].id, "D2114");
  assert.equal(cart.total, 272);
  assert.equal(cart.eta_minutes, 18);
  const edit = await say("make it two");
  assert.equal(edit.kind, "refuse");
  assert.match(edit.text, /544/);
  assert.match(edit.text, /299/);
  assert.deepEqual(await call("view_cart"), cart);
  assert.deepEqual((await call("list_orders")).orders, []);
  assert.equal((await say("review cart")).kind, "preview");
  const receipt = await say("yes");
  assert.equal(receipt.kind, "ordered");
  assert.equal(
    (await call("track_order", { order_id: receipt.order.order_id })).total,
    272,
  );
});

test("All eight required tools work over Streamable HTTP for two isolated diners", async (t) => {
  const open = await session(t);
  const { call } = await open();
  const other = await open();
  const { restaurants } = await call("search_restaurants", {
    veg: true,
    min_spice: 4,
    max_total: 299,
    max_eta_minutes: 30,
    rank_by: "rating",
  });
  const choice = restaurants[0];
  const { dishes } = await call("get_menu", { restaurant_id: choice.id });
  const item = dishes.find((d) => d.id === choice.offer.dish_id);
  assert.ok(item && item.spice_level >= 4 && item.veg_type === "veg");
  assert.ok(
    !item.allergens.includes("peanut") &&
      item.eta_minutes <= 30 &&
      item.price < 300,
  );
  const added = await call("add_to_cart", { dish_id: item.id, quantity: 1 });
  assert.deepEqual(await call("view_cart"), added);
  assert.equal((await other.call("view_cart")).total, 0);
  const preview = await call("preview_order");
  assert.equal(preview.total, item.price);
  const consent = { confirmation_id: preview.confirmation_id };
  await assert.rejects(other.call("place_order", consent), {
    code: "CONFIRMATION",
  });
  // Simulate one explicit yes after inspecting the matching preview.
  const { order_id } = await call("place_order", consent);
  await assert.rejects(call("place_order", consent), { code: "CONFIRMATION" });
  assert.equal((await call("track_order", { order_id })).total, item.price);
  await assert.rejects(other.call("cancel_order", { order_id }), {
    code: "ORDER",
  });
  assert.equal((await call("cancel_order", { order_id })).status, "CANCELLED");
});

test("Direct additions respect diet, excluded peanut, closed kitchen and the total for two", async (t) => {
  const open = await session(t);
  const { call } = await open();
  const initial = await call("view_cart");
  for (const [dish_id, quantity, code] of [
    ["D0002", 1, "DIET"],
    ["D2103", 1, "ALLERGEN"],
    ["D0305", 1, "CLOSED"],
    ["D2114", 2, "BUDGET"],
  ]) {
    await assert.rejects(call("add_to_cart", { dish_id, quantity }), { code });
    assert.deepEqual(await call("view_cart"), initial);
  }
});

test("A ₹2,770 MCP basket needs a fresh second ID and a second decision", async (t) => {
  const open = await session(t);
  const { call } = await open({ ...diner, city: "Mumbai", budget: 3000 });
  await call("add_to_cart", { dish_id: "D1680", quantity: 10 });
  const preview = await call("preview_order");
  assert.equal(preview.total, 2770);
  assert.equal(preview.requires_second_confirmation, true);
  const approve = (confirmation_id) => call("place_order", { confirmation_id });
  const again = await approve(preview.confirmation_id);
  assert.equal(again.requires_second_confirmation, true);
  assert.ok(
    again.confirmation_id && again.confirmation_id !== preview.confirmation_id,
  );
  assert.equal(again.expires_at, preview.expires_at);
  await assert.rejects(approve(preview.confirmation_id), {
    code: "CONFIRMATION",
  });
  assert.deepEqual((await call("list_orders")).orders, []);
  const order = await approve(again.confirmation_id);
  assert.equal(order.total, 2770);
  assert.equal((await call("list_orders")).orders.length, 1);
});
