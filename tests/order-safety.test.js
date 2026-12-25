import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { chat } from "../src/http/chat.js";
import { message } from "./request.js";
import { connect, callTool } from "../src/mcp/client.js";
import { turn } from "../src/agent/turn.js";
import { vocabulary } from "../src/agent/dish.js";
import { profile } from "../src/profile.js";
process.env.STREAM_DELAY = "0";
process.env.STAGE_MS = "60000";
async function setup(t, opts = {}) {
  const h = await launch(chat);
  const p = profile.parse({
    city: "Bengaluru",
    diet: "nonveg",
    budget: 4000,
    ...opts,
  });
  const token = await h.issue(p);
  const client = await connect(h.base + "/mcp", token);
  t.after(async () => {
    await client.close();
    await h.close();
  });
  const tool = (name, args = {}) => callTool(client, name, args);
  const say = (text) => message(h, token, text);
  const cart = () => tool("view_cart");
  const add = (dish_id, quantity = 1) =>
    tool("add_to_cart", { dish_id, quantity });
  const place = async (id = "D1216") => {
    await add(id);
    const { confirmation_id } = await tool("preview_order");
    return tool("place_order", { confirmation_id });
  };
  return { h, token, p, client, tool, say, cart, add, place };
}
test("01 · spoken allergy applies to named dishes, other clients and earlier previews", async (t) => {
  const { say, tool, cart, add } = await setup(t);
  await add("D2103");
  const { confirmation_id } = await tool("preview_order");
  await say("I am allergic to peanuts");
  await assert.rejects(tool("place_order", { confirmation_id }), {
    code: "CONFIRMATION",
  });
  await assert.rejects(tool("preview_order"), { code: "ALLERGEN" });
  assert.equal((await say("review cart")).kind, "refuse");
  assert.equal((await say("yes")).kind, "clarify");
  assert.equal((await tool("list_orders")).orders.length, 0);
  await say("clear cart");
  await say("I am allergic to peanuts");
  await say("order lemon rice");
  assert.equal((await cart()).total, 0);
  await assert.rejects(add("D2103"), { code: "ALLERGEN" });
});
test("01 · vegetarian disclosure persists across a named request", async (t) => {
  const { say, cart } = await setup(t);
  await say("I am vegetarian");
  await say("order butter chicken");
  assert.equal((await cart()).total, 0);
  assert.equal((await say("order a dosa")).kind, "preview");
});
test("03 · an order budget survives empty-cart turns and can be revised explicitly", async (t) => {
  const { say, cart } = await setup(t);
  await say("my budget is 300");
  await say("order two dosas");
  assert.equal((await cart()).total, 0);
  await say("change my budget to 600");
  assert.equal((await say("order two dosas")).preview.total, 544);
});
test("04 · menu price change before add rolls the whole edit back", async (t) => {
  const { h, p, tool, cart } = await setup(t);
  const before = await cart();
  const call = async (name, args) => {
    if (name === "add_to_cart")
      await h.db.run("UPDATE dishes SET price=450 WHERE id=$1", args.dish_id);
    return tool(name, args);
  };
  assert.equal(
    (await turn("order a dosa under 300", p, {}, call, null, vocabulary(h.db)))
      .kind,
    "refuse",
  );
  assert.deepEqual(await cart(), before);
});

test("02 · last means newest, even if terminal, and ambiguous cancellations ask", async (t) => {
  const { place, tool, say } = await setup(t);
  const first = await place(),
    last = await place("D1202");
  assert.equal((await say("cancel order")).kind, "clarify");
  await tool("cancel_order", { order_id: last.order_id });
  const reply = await say("cancel last order");
  assert.equal(reply.order.order_id, last.order_id);
  assert.ok(!reply.tools.includes("cancel_order"));
  assert.equal(
    (await tool("track_order", { order_id: first.order_id })).status,
    "PLACED",
  );
});
test("18 · full and short IDs can resolve an older receipt without guessing on collisions", async (t) => {
  const { h, place, tool, say } = await setup(t);
  const first = await place();
  for (let i = 0; i < 30; i++) await place("D1201");
  assert.equal((await tool("list_orders")).orders.length, 30);
  const id = first.order_id,
    prefix = id.slice(0, 8);
  for (const key of [id, prefix])
    assert.equal((await say("track order " + key)).order.order_id, id);
  const second = (await tool("list_orders")).orders[0].order_id;
  await h.db.run(
    "UPDATE orders SET id=$1 WHERE id=$2",
    prefix + second.slice(8),
    second,
  );
  assert.equal((await say("cancel order " + prefix)).kind, "clarify");
  assert.equal((await tool("track_order", { order_id: id })).status, "PLACED");
});
test("19 · status and tracking use the same city, exact IDs can cross cities", async (t) => {
  const { h, token, p, place, say } = await setup(t);
  const first = await place();
  const result = await fetch(h.base + "/api/me", {
    method: "PUT",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: JSON.stringify({ city: "Mumbai", budget: p.budget, diet: p.diet }),
  });
  assert.ok(result.ok);
  for (const s of ["order status", "track my order", "where is my order"]) {
    const answer = await say(s);
    assert.equal(answer.order, undefined);
    assert.match(answer.text, /No order.*Mumbai/);
  }
  assert.match((await say("track order " + first.order_id)).text, /Bengaluru/);
});

test("05–07 · polite removals decrement exactly, missing sources cannot replace another line", async (t) => {
  const { say, cart } = await setup(t);
  await say("order 3 dosas");
  const initial = await cart();
  for (const phrase of [
    "swap the idli for paneer",
    "remove four dosas",
    "delete zero dosa",
    "please remove idli",
  ]) {
    assert.equal((await say(phrase)).kind, "clarify", phrase);
    assert.deepEqual(await cart(), initial);
  }
  await say("remove one dosa");
  assert.equal((await cart()).items[0].quantity, 2);
  await say("could you please remove one dosa?");
  assert.equal((await cart()).items[0].quantity, 1);
  await say("please remove dosa");
  assert.equal((await cart()).items.length, 0);
});
test("08 · questions look up menus without changing the basket or previewing", async (t) => {
  const { say, cart } = await setup(t);
  const old = await cart();
  for (const s of [
    "is butter chicken available?",
    "How much is butter chicken?",
    "Do you have dosa?",
  ]) {
    const r = await say(s);
    assert.equal(r.kind, "options", r.text);
    assert.ok(r.options.length > 0);
    assert.ok(!r.tools.includes("preview_order"));
    assert.deepEqual(await cart(), old);
  }
});
test("09 · only valid portion counts can write, including suffixes", async (t) => {
  const { say, cart } = await setup(t);
  for (const phrase of [
    "I want 0 dosas",
    "I want 100 dosas",
    "I want 2.5 dosas",
    "order dosa x 2.5",
    "get me 1/2 dosa",
    "order 2.7x dosa",
  ]) {
    assert.equal((await say(phrase)).kind, "clarify", phrase);
    assert.equal((await cart()).total, 0);
  }
  for (const phrase of [
    "I want two dosas",
    "get me 2x dosa",
    "order dosa 2 plates",
  ]) {
    assert.equal((await say(phrase)).preview.items[0].quantity, 2);
    await say("clear cart");
  }
});
test("10–11 · a spice edit retains dish, kitchen and count. Zero is a valid upper bound", async (t) => {
  const { say } = await setup(t);
  const original = (await say("order 3 spicy dosas")).preview;
  const mild = (await say("make it mild")).preview;
  assert.equal(mild.restaurant.id, original.restaurant.id);
  assert.equal(mild.items[0].quantity, 3);
  assert.match(mild.items[0].name, /Dosa/);
  assert.ok(mild.items[0].spice_level <= 2);
  await say("clear cart");
  assert.equal(
    (await say("order something with no spice")).preview.items[0].spice_level,
    0,
  );
});
test("20 · strict time bounds retain the operator, including multiple limits", async (t) => {
  const { say, p } = await setup(t);
  const { parseRequest } = await import("../src/agent/language.js");
  for (const [text, minutes] of [
    ["less than 18 minutes", 17],
    ["under 18 min", 17],
    ["within 18 minutes", 18],
    ["within 18 minutes and below 18 mins", 17],
  ])
    assert.equal(
      parseRequest("order a dosa in " + text, p).filters.max_eta_minutes,
      minutes,
    );
  const { preview } = await say("order a dosa in less than 18 minutes");
  assert.ok(preview.eta_minutes < 18);
});

test("12 · missing first and middle lines remain removable without losing a valid dish", async (t) => {
  const { h, add, cart, tool } = await setup(t);
  for (const id of ["D1216", "D1201", "D1202"]) await add(id);
  await tool("preview_order");
  await h.db.run("DELETE FROM dishes WHERE id IN ('D1216','D1201')");
  const basket = await cart();
  assert.deepEqual(
    basket.unavailable.map((i) => i.id),
    ["D1216", "D1201"],
  );
  assert.deepEqual(
    basket.items.map((i) => i.id),
    ["D1202"],
  );
  await assert.rejects(tool("preview_order"), { code: "DISH" });
  for (const id of ["D1216", "D1201"])
    await tool("edit_cart", { mode: "remove", dish_id: id });
  assert.equal((await tool("preview_order")).items[0].id, "D1202");
});
test("15 · clearing a visibly empty cart preserves a held basket", async (t) => {
  const { h, token, add, cart, tool } = await setup(t);
  const set = async (city, allergens = []) =>
    assert.ok(
      (
        await fetch(h.base + "/api/me", {
          method: "PUT",
          headers: {
            authorization: "Bearer " + token,
            "content-type": "application/json",
          },
          body: JSON.stringify({ city, allergens, diet: "nonveg" }),
        })
      ).ok,
    );
  await add("D1216");
  await set("Mumbai");
  await set("Bengaluru", ["dairy"]);
  const before = await cart();
  assert.equal(before.total, 0);
  assert.deepEqual(await tool("edit_cart", { mode: "clear" }), before);
  await set("Bengaluru");
  assert.equal((await cart()).items[0].id, "D1216");
});

test("13 and 22 · SDK discovery describes real edit and checkout shapes", async (t) => {
  const { client, add, tool, cart } = await setup(t);
  const { tools } = await client.listTools();
  const edit = tools.find((t) => t.name === "edit_cart").inputSchema;
  assert.equal(edit.oneOf.length, 5);
  assert.ok(
    edit.oneOf
      .find((v) => v.properties.mode.const === "set")
      .required.includes("quantity"),
  );
  const placed = tools.find((t) => t.name === "place_order").outputSchema;
  assert.equal(placed.oneOf.length, 2);
  const schema = await import("../src/mcp/types.js");
  for (const invalid of [
    { total: 500 },
    { total: 2208, requires_second_confirmation: true },
  ])
    assert.equal(schema.placed.safeParse(invalid).success, false);
  await add("D1216", 3);
  const swapped = await tool("edit_cart", {
    mode: "swap",
    dish_id: "D1201",
    replace_id: "D1216",
  });
  assert.equal(swapped.items[0].quantity, 3);
  const minus = await tool("edit_cart", {
    mode: "remove",
    dish_id: "D1201",
    quantity: 1,
  });
  assert.equal(minus.items[0].quantity, 2);
  for (const bad of [
    { mode: "set", dish_id: "D1201" },
    { mode: "remove", dish_id: "D1201", quantity: 3 },
    { mode: "clear", quantity: 1 },
    { mode: "swap", dish_id: "D1201" },
    { mode: "replace", dish_id: "D1201", quantity: 2 },
  ]) {
    await assert.rejects(tool("edit_cart", bad));
    assert.deepEqual(await cart(), minus);
  }
});
test("21 and 23 · rankings and dish quotes agree for all six cities", async (t) => {
  const { h } = await setup(t);
  const { cities } = await import("../src/geo.js");
  const { search, menu } = await import("../src/catalog.js");
  for (const city of Object.keys(cities)) {
    const p = profile.parse({ city, diet: "nonveg", budget: 4000 });
    for (const rank_by of ["rating", "price", "eta"]) {
      const { restaurants } = await search(h.db, p, {
        rank_by,
        include_closed: true,
      });
      let closed = false,
        previous;
      for (const r of restaurants) {
        if (!r.is_open && !closed) {
          previous = undefined;
          closed = true;
        }
        assert.ok(!(closed && r.is_open));
        const ds = (await menu(h.db, r.id, p)).dishes;
        const offer = ds.find((d) => d.id === r.offer.dish_id);
        assert.equal(offer.price, r.offer.price);
        assert.equal(offer.eta_minutes, r.eta_minutes);
        assert.equal(r.offer.eta_minutes, r.eta_minutes);
        assert.equal(r.min_price, Math.min(...ds.map((d) => d.price)));
        if (rank_by === "eta")
          assert.equal(
            r.eta_minutes,
            Math.min(...ds.map((d) => d.eta_minutes)),
          );
        else assert.equal(r.offer.price, r.min_price);
        const key =
          rank_by === "rating"
            ? -r.rating
            : rank_by === "price"
              ? r.min_price
              : r.eta_minutes;
        assert.ok(previous === undefined || previous <= key);
        previous = key;
      }
    }
  }
});

test("14 · usual is rechecked against current price, dish restrictions, time and quantity", async (t) => {
  const { h, say, place } = await setup(t);
  await place("D1202");
  for (const s of ["my usual but vegetarian", "my usual within 10 minutes"])
    assert.equal((await say(s)).kind, "refuse");
  await h.db.run("UPDATE dishes SET price=200 WHERE id='D1202'");
  const usual = await say("my usual for 2");
  assert.equal(usual.options[0].price, 200);
  const receipt = await say("add first");
  assert.equal(receipt.preview.items[0].quantity, 2);
  assert.equal(receipt.preview.total, 400);
});
test("16–17 · city aliases and named nonveg dishes survive restaurant search", async (t) => {
  const { tool, say } = await setup(t, { budget: 500 });
  const search = async (city) =>
    (await tool("search_restaurants", { city })).restaurants.map((r) => r.id);
  const canonical = await search("Bengaluru");
  assert.ok(canonical.length > 0);
  for (const city of ["Bangalore", " Bengaluru ", "bANGAlore"])
    assert.deepEqual(await search(city), canonical);
  assert.deepEqual(await search("Mumbai"), []);
  const r = await say("order nonveg food from Sweet Corner 85");
  assert.equal(r.preview.restaurant.id, "R085");
  assert.ok(["D2121", "D2123"].includes(r.preview.items[0].id));
});

test("01 · removing an unsafe line keeps the allergy active until an explicit clear or checkout", async (t) => {
  const { say, cart, tool, add } = await setup(t);
  await add("D2103");
  await say("I can't eat peanuts, dairy and eggs");
  const removed = await say("remove lemon rice");
  assert.equal(removed.kind, "clear", removed.text);
  await assert.rejects(add("D2103"), { code: "ALLERGEN" });
  await assert.rejects(add("D1216"), { code: "ALLERGEN" });
  await say("order lemon rice");
  assert.equal((await cart()).total, 0);
  await tool("edit_cart", { mode: "clear" });
  assert.equal((await add("D2103")).total, 272);
});
test("01 and 03 · a second chat shares active limits. Incomplete revisions cannot loosen them", async (t) => {
  const { say, h, cart, token, tool } = await setup(t);
  await say("my budget is 300");
  await say("my budget is 0, no peanuts");
  const second = await h.post(
    "/api/chat",
    { text: "order two dosas", conversationId: crypto.randomUUID() },
    token,
  );
  await second.text();
  assert.equal((await cart()).total, 0);
  await assert.rejects(tool("add_to_cart", { dish_id: "D2118", quantity: 2 }), {
    code: "BUDGET",
  });
});

test("03 · named dish caps also protect additions from other clients", async (t) => {
  const { say, add, cart } = await setup(t);
  const review = await say("order a dosa under 300");
  assert.equal(review.kind, "preview");
  const before = await cart();
  await assert.rejects(add(before.items[0].id), { code: "BUDGET" });
  assert.deepEqual(await cart(), before);
  assert.equal((await say("yes")).kind, "ordered");
  assert.equal((await add(before.items[0].id, 2)).total, 2 * before.total);
});
