import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
test("Shared links enforce both diets, hide private details and expire", async (t) => {
  const h = await launch();
  t.after(h.close);
  const host = await h.issue({
    city: "Pune",
    address: "Private",
    diet: "veg",
    budget: 2500,
  });
  const other = await h.issue({
    city: "Pune",
    diet: "nonveg",
    allergens: ["peanut"],
  });
  const add = await h.post(
    "/api/tools/add_to_cart",
    { dish_id: "D0558" },
    host,
  );
  assert.ok(add.ok);
  const { code } = await (await h.post("/api/invites", {}, host)).json();
  const path = "/api/group/" + code;
  const get = () =>
    fetch(h.base + path, { headers: { Authorization: "Bearer " + other } });
  const data = await (await get()).json();
  assert.ok(!JSON.stringify(data).includes("Private"));
  assert.ok(data.dishes.length);
  assert.ok(
    data.dishes.every(
      (d) => d.veg_type === "veg" && !d.allergens.includes("peanut"),
    ),
  );
  assert.equal((await h.post(path, { dish_id: "D0558" }, other)).status, 400);
  assert.equal(
    (await h.post(path, { dish_id: data.dishes[0].id }, other)).status,
    200,
  );
  assert.equal(
    (await (await h.post("/api/tools/view_cart", {}, other)).json()).total,
    0,
  );
  await h.db.run("UPDATE users SET invite_expires=1");
  assert.equal((await get()).status, 404);
});
