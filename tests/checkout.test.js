import test from "node:test";
import assert from "node:assert/strict";
import { openDB, user, atomic } from "../src/db.js";
import { identify, create } from "../src/auth.js";
import { commerce } from "../src/commerce.js";
import { updateProfile } from "../src/cart.js";
import { restaurants, dishes } from "../src/seed.js";
import { stages, status } from "../src/lifecycle.js";
function setup(t, opts = {}) {
  const db = openDB(":memory:");
  t.after(() => db.close());
  const id = identify(
    db,
    create(db, { diet: "veg", city: "Pune", budget: 10000, ...opts }),
  );
  const run = (name, args = {}) => commerce(db, id, name, args);
  const add = (quantity = 1, dish_id = "D0558") =>
    run("add_to_cart", { dish_id, quantity });
  const preview = () => run("preview_order").confirmation_id;
  const place = (confirmation_id) => run("place_order", { confirmation_id });
  return { db, id, run, add, preview, place };
}
for (const quantity of [19, 20, 21]) {
  test("High value threshold at ₹" + quantity * 100, (t) => {
    const { add, preview, place } = setup(t);
    add(quantity);
    const id = preview();
    const result = place(id);
    assert.throws(() => place(id), /expired/);
    if (quantity <= 20) assert.equal(result.status, "PLACED");
    else {
      assert.ok(result.requires_second_confirmation);
      assert.equal(result.order_id, undefined);
      assert.equal(place(result.confirmation_id).status, "PLACED");
    }
  });
}
test("Expired, superseded, forged, changed and replayed previews fail closed", (t) => {
  const { db, run, add, preview, place } = setup(t);
  assert.throws(preview);
  add();
  const first = preview(),
    next = preview();
  assert.throws(() => place(first));
  assert.throws(() => place("other"));
  db.exec("UPDATE previews SET expires=0");
  assert.throws(() => place(next));
  const prior = preview();
  add();
  assert.throws(() => place(prior));
  const fresh = preview();
  assert.equal(place(fresh).total, 200);
  assert.throws(() => place(fresh));
  assert.equal(run("list_orders").orders.length, 1);
});
test("Cart edits, stale revisions, mismatched restaurant, invalid quantity and budget", (t) => {
  const { run, add } = setup(t, { budget: 200 });
  for (const invalid of [0, -1, 0.5, 100, Infinity])
    assert.throws(() => add(invalid));
  add(2);
  assert.throws(() => add(), /budget/);
  assert.throws(
    () => run("add_to_cart", { restaurant_id: "R001", dish_id: "D0558" }),
    /restaurant/,
  );
  assert.throws(
    () => run("edit_cart", { mode: "clear", revision: 0 }),
    /changed/,
  );
  assert.equal(run("view_cart").total, 200);
});
test("Allergen and diet conflicts reject the write even by ID", (t) => {
  const { add, run } = setup(t, { allergens: ["peanuts"] });
  assert.throws(() => add(1), /peanut/);
  const item = [...dishes.values()].find(
    (d) =>
      d.veg_type === "nonveg" &&
      restaurants.find((r) => r.id === d.restaurant_id).city === "Pune",
  );
  assert.throws(() => add(1, item.id), /diet/);
  assert.equal(run("view_cart").total, 0);
});
test("Changing the address invalidates a preview, conflicting allergy cannot be saved silently", (t) => {
  const { db, id, add, preview, place } = setup(t);
  add();
  const token = preview();
  const p = user(db, id).profile;
  assert.throws(() =>
    atomic(db, () => updateProfile(db, id, { ...p, allergens: ["peanut"] })),
  );
  atomic(db, () => updateProfile(db, id, { ...p, address: "New address" }));
  assert.throws(() => place(token));
});
test("Restaurants that close and prices that change after preview prevent checkout", (t) => {
  const { db, add, preview, place } = setup(t);
  add();
  const token = preview();
  db.exec("UPDATE restaurants SET is_open=0 WHERE id='R023'");
  assert.throws(() => place(token), /closed/);
  db.exec(
    "UPDATE restaurants SET is_open=1 WHERE id='R023'; UPDATE dishes SET price=price+1 WHERE id='D0558'",
  );
  assert.throws(() => place(token), /preview/);
});
test("Simulator advances from timestamps and prevents late cancellation", (t) => {
  const { add, run, preview, place, db } = setup(t);
  add();
  const { order_id } = place(preview());
  stages.forEach((s, i) =>
    assert.equal(
      status({ placed: 0 }, i * (Number(process.env.STAGE_MS) || 15000)),
      s,
    ),
  );
  db.exec("UPDATE orders SET placed=1");
  assert.equal(run("track_order", { order_id }).status, "DELIVERED");
  assert.throws(() => run("cancel_order", { order_id }), /started/);
});
