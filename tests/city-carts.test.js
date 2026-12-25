import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { chat } from "../src/http/chat.js";
import { message } from "./request.js";
import { cities } from "../src/geo.js";

process.env.STREAM_DELAY = "0";
const profile = (city, overrides = {}) => ({
  city,
  budget: 500,
  diet: "nonveg",
  allergens: [],
  ...overrides,
});
function client(h, token) {
  const headers = {
    authorization: "Bearer " + token,
    "content-type": "application/json",
  };
  const account = async () =>
    (await fetch(h.base + "/api/me", { headers })).json();
  const update = (city, opts) =>
    fetch(h.base + "/api/me", {
      headers,
      method: "PUT",
      body: JSON.stringify(profile(city, opts)),
    });
  const move = async (city, opts) => {
    const r = await update(city, opts);
    assert.equal(r.status, 200, await r.text());
    assert.equal((await account()).profile.city, city);
  };
  const tool = async (name, args = {}) =>
    (await h.post("/api/tools/" + name, args, token)).json();
  const cart = () => tool("view_cart");
  const add = (dish_id) => tool("add_to_cart", { dish_id });
  return {
    move,
    update,
    account,
    tool,
    cart,
    add,
    say: (text) => message(h, token, text),
  };
}
async function setup(t) {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue(profile("Bengaluru"));
  const c = client(h, token);
  const original = await c.add("D1216");
  assert.equal(original.total, 184);
  return { h, token, ...c, original };
}

test("A populated Bengaluru cart no longer blocks Mumbai and its checkout cannot follow the diner", async (t) => {
  const { h, token, move, say, tool, cart, original } = await setup(t);
  const { code } = await (await h.post("/api/invites", {}, token)).json();
  assert.equal((await say("review cart")).kind, "preview");
  const { confirmation_id } = await tool("preview_order");
  await move("Mumbai");
  const { restaurants } = await tool("search_restaurants", {
    include_closed: true,
  });
  assert.equal(restaurants.length, 20);
  assert.equal(restaurants.filter((r) => r.is_open).length, 18);
  assert.ok(restaurants.every((r) => r.city === "Mumbai"));
  assert.equal((await cart()).total, 0);
  assert.equal((await say("yes")).kind, "clarify");
  assert.equal(
    (await tool("place_order", { confirmation_id })).code,
    "CONFIRMATION",
  );
  assert.equal(
    (await h.post("/api/group/" + code, { dish_id: "D1216" }, token)).status,
    404,
  );
  assert.equal(
    (await tool("add_to_cart", { dish_id: "D1216" })).code,
    "RESTAURANT",
  );
  const m = await say("order dosa");
  assert.equal(m.preview.restaurant.city, "Mumbai");
  assert.equal(m.preview.address, "Mumbai centre");
  await move("Bengaluru");
  assert.deepEqual((await cart()).items, original.items);
  assert.ok((await cart()).revision > original.revision);
  assert.equal(
    (await tool("place_order", { confirmation_id })).code,
    "CONFIRMATION",
  );
  await move("Mumbai");
  assert.deepEqual((await cart()).items, m.preview.items);
  assert.deepEqual((await tool("list_orders")).orders, []);
});
test("Bengaluru proposals and reorder history stay in Bengaluru", async (t) => {
  const { move, cart, say } = await setup(t);
  assert.equal((await say("order chilli paneer")).kind, "switch");
  await move("Mumbai");
  assert.equal((await say("replace cart")).kind, "clarify");
  assert.equal((await cart()).total, 0);
  await move("Bengaluru");
  await say("review cart");
  assert.equal((await say("yes")).kind, "ordered");
  await move("Mumbai");
  assert.equal((await say("my usual")).kind, "clarify");
  assert.match((await say("did you order it")).text, /No order.*Mumbai/);
  assert.equal((await say("cancel order")).kind, "clarify");
  await move("Bengaluru");
  assert.equal((await say("my usual")).options[0].id, "D1216");
  assert.equal((await cart()).total, 0);
});
for (const [key, opts] of [
  ["allergen", { allergens: ["dairy"] }],
  ["budget", { budget: 150 }],
  ["diet", { diet: "jain" }],
  ["restaurant closure", {}],
]) {
  test(
    "A saved cart stays inactive after a change in " +
      key +
      " and can be recovered",
    async (t) => {
      const { h, move, cart, account, original } = await setup(t);
      await move("Mumbai");
      if (key === "restaurant closure")
        await h.db.run("UPDATE restaurants SET is_open=0 WHERE id='R049'");
      await move("Bengaluru", opts);
      assert.equal((await cart()).total, 0);
      assert.equal((await account()).savedCartOnHold, true);
      await move("Mumbai");
      assert.equal((await account()).savedCartOnHold, false);
      await move("Bengaluru", opts);
      if (key === "restaurant closure")
        await h.db.run("UPDATE restaurants SET is_open=1 WHERE id='R049'");
      await move("Bengaluru");
      assert.equal((await account()).savedCartOnHold, false);
      assert.deepEqual((await cart()).items, original.items);
    },
  );
}
test("Adding a new eligible item supersedes only the inactive cart in that city", async (t) => {
  const { move, cart, account, tool, add } = await setup(t);
  await move("Mumbai");
  await move("Bengaluru", { diet: "jain" });
  assert.equal((await account()).savedCartOnHold, true);
  const { restaurants } = await tool("search_restaurants");
  const d = restaurants[0].top_dishes[0];
  await add(d.id);
  await move("Mumbai");
  await move("Bengaluru");
  assert.equal((await account()).savedCartOnHold, false);
  assert.deepEqual(
    (await cart()).items.map((i) => i.id),
    [d.id],
  );
});
test("Invalid coordinates and conflicting in-city settings roll back without losing a preview", async (t) => {
  const { cart, account, say, update, original } = await setup(t);
  await say("review cart");
  assert.equal(
    (await update("Mumbai", { lat: 12.97, lng: 77.59 })).status,
    400,
  );
  assert.equal(
    (await update("Bengaluru", { allergens: ["dairy"] })).status,
    400,
  );
  assert.equal((await account()).profile.city, "Bengaluru");
  assert.deepEqual(await cart(), original);
  assert.equal((await say("yes")).kind, "ordered");
});
test("Saved carts survive a database restart and are isolated by owner", async (t) => {
  let h = await launch(chat);
  const schema = h.db.schema;
  const token = await h.issue(profile("Bengaluru"));
  try {
    const c = client(h, token);
    await c.add("D1216");
    await c.move("Mumbai");
  } finally {
    await h.close(true);
  }
  h = await launch(chat, schema);
  t.after(h.close);
  const other = client(h, await h.issue(profile("Mumbai")));
  await other.move("Bengaluru");
  assert.equal((await other.cart()).total, 0);
  const c = client(h, token);
  await c.move("Bengaluru");
  assert.equal((await c.cart()).total, 184);
  assert.equal((await other.cart()).total, 0);
});

test("All 30 directed city changes work with a full and distinct cart on both sides", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const c = client(h, await h.issue(profile("Bengaluru")));
  const keys = Object.keys(cities);
  const items = new Map();
  for (const city of keys) {
    await c.move(city);
    assert.equal((await c.cart()).total, 0);
    const { restaurants } = await c.tool("search_restaurants", {
      include_closed: true,
    });
    assert.equal(restaurants.length, 20);
    assert.ok(restaurants.every((r) => r.city === city));
    const d = restaurants.find((r) => r.is_open).top_dishes[0];
    await c.add(d.id);
    items.set(city, d.id);
  }
  for (const source of keys)
    for (const dest of keys) {
      if (source === dest) continue;
      await c.move(source);
      assert.equal((await c.cart()).items[0].id, items.get(source));
      await c.move(dest);
      const cart = await c.cart();
      assert.equal(cart.restaurant.city, dest);
      assert.deepEqual(
        cart.items.map((item) => item.id),
        [items.get(dest)],
      );
    }
});
