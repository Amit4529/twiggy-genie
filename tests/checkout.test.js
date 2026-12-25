import test from "node:test";
import assert from "node:assert/strict";
import { user, atomic } from "../src/db.js";
import { testDB } from "./harness.js";
import { identify, create } from "../src/auth.js";
import { commerce } from "../src/commerce.js";
import { updateProfile } from "../src/cart.js";
import { restaurants, dishes } from "../src/seed.js";
import { stages, status } from "../src/lifecycle.js";
async function setup(t, opts = {}) {
  const db = await testDB();
  t.after(() => db.close());
  const id = await identify(
    db,
    await create(db, { diet: "veg", city: "Pune", budget: 10000, ...opts }),
  );
  const run = (name, args = {}) => commerce(db, id, name, args);
  const add = (quantity = 1, dish_id = "D0558") =>
    run("add_to_cart", { dish_id, quantity });
  const preview = async () => (await run("preview_order")).confirmation_id;
  const place = (confirmation_id) => run("place_order", { confirmation_id });
  return { db, id, run, add, preview, place };
}
for (const quantity of [19, 20, 21]) {
  test("High value threshold at ₹" + quantity * 100, async (t) => {
    const { add, preview, place } = await setup(t);
    await add(quantity);
    const id = await preview();
    const result = await place(id);
    await assert.rejects(() => place(id), /expired/);
    if (quantity <= 20) assert.equal(result.status, "PLACED");
    else {
      assert.ok(result.requires_second_confirmation);
      assert.equal(result.order_id, undefined);
      assert.equal((await place(result.confirmation_id)).status, "PLACED");
    }
  });
}
test("Expired, superseded, forged, changed and replayed previews fail closed", async (t) => {
  const { db, run, add, preview, place } = await setup(t);
  await assert.rejects(preview);
  await add();
  const first = await preview(),
    next = await preview();
  await assert.rejects(() => place(first));
  await assert.rejects(() => place("other"));
  await db.run("UPDATE previews SET expires=0");
  await assert.rejects(() => place(next));
  const prior = await preview();
  await add();
  await assert.rejects(() => place(prior));
  const fresh = await preview();
  assert.equal((await place(fresh)).total, 200);
  await assert.rejects(() => place(fresh));
  assert.equal((await run("list_orders")).orders.length, 1);
});
test("Cart edits, stale revisions, mismatched restaurant, invalid quantity and budget", async (t) => {
  const { run, add } = await setup(t, { budget: 200 });
  for (const invalid of [0, -1, 0.5, 100, Infinity])
    await assert.rejects(() => add(invalid));
  await add(2);
  await assert.rejects(() => add(), /budget/);
  await assert.rejects(
    () => run("add_to_cart", { restaurant_id: "R001", dish_id: "D0558" }),
    /restaurant/,
  );
  await assert.rejects(
    () => run("edit_cart", { mode: "clear", revision: 0 }),
    /changed/,
  );
  assert.equal((await run("view_cart")).total, 200);
});
test("Allergen and diet conflicts reject the write even by ID", async (t) => {
  const { add, run } = await setup(t, { allergens: ["peanuts"] });
  await assert.rejects(() => add(1), /peanut/);
  const item = [...dishes.values()].find(
    (d) =>
      d.veg_type === "nonveg" &&
      restaurants.find((r) => r.id === d.restaurant_id).city === "Pune",
  );
  await assert.rejects(() => add(1, item.id), /diet/);
  assert.equal((await run("view_cart")).total, 0);
});
test("Changing the address invalidates a preview, conflicting allergy cannot be saved silently", async (t) => {
  const { db, id, add, preview, place } = await setup(t);
  await add();
  const token = await preview();
  const p = (await user(db, id)).profile;
  await assert.rejects(() =>
    atomic(db, () => updateProfile(db, id, { ...p, allergens: ["peanut"] })),
  );
  await atomic(db, () =>
    updateProfile(db, id, { ...p, address: "New address" }),
  );
  await assert.rejects(() => place(token));
});
test("Restaurants that close and prices that change after preview prevent checkout", async (t) => {
  const { db, add, preview, place } = await setup(t);
  await add();
  const token = await preview();
  await db.run("UPDATE restaurants SET is_open=0 WHERE id='R023'");
  await assert.rejects(() => place(token), /closed/);
  await db.run(
    "UPDATE restaurants SET is_open=1 WHERE id='R023'; UPDATE dishes SET price=price+1 WHERE id='D0558'",
  );
  await assert.rejects(() => place(token), /preview/);
});
test("Simulator advances from timestamps and prevents late cancellation", async (t) => {
  const { add, run, preview, place, db } = await setup(t);
  await add();
  const { order_id } = await place(await preview());
  stages.forEach((s, i) =>
    assert.equal(
      status({ placed: 0 }, i * (Number(process.env.STAGE_MS) || 15000)),
      s,
    ),
  );
  await db.run("UPDATE orders SET placed=1");
  assert.equal((await run("track_order", { order_id })).status, "DELIVERED");
  await assert.rejects(() => run("cancel_order", { order_id }), /started/);
});
