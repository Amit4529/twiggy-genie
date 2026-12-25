import test from "node:test";
import assert from "node:assert/strict";
import { restaurants, dishes } from "../src/seed.js";
import { search, menu } from "../src/catalog.js";
import { testDB } from "./harness.js";
const db = await testDB();
test.after(() => db.close());
import { profile, allergens } from "../src/profile.js";
import * as t from "../src/mcp/types.js";
import { distance, travel, cities } from "../src/geo.js";
import { conflict } from "../src/policy.js";
import { photo } from "../web/photos.js";
test("Preserve the supplied IDs, city coverage, and actual spice scale", async () => {
  assert.equal(restaurants.length, 120);
  assert.equal(dishes.size, 3000);
  assert.equal(
    [...dishes.values()].filter((d) => d.spice_level === 0).length,
    430,
  );
  for (const d of dishes.values()) {
    assert.match(photo("", d.restaurant_id, d.name), /dish-photo/);
    assert.ok(d.allergens.every((a) => allergens.includes(a)));
  }
  for (const r of restaurants) {
    assert.ok(cities[r.city]);
    const data = await menu(
      db,
      r.id,
      profile.parse({ city: r.city, diet: "nonveg" }),
    );
    assert.equal(data.dishes.length, 25);
    t.menu.parse(data);
  }
});
test("ETA uses coordinates and positive travel time", async () => {
  const a = { lat: 0, lng: 0 },
    b = { lat: 0, lng: 1 };
  assert.equal(travel(a, a), 0);
  assert.equal(travel(a, b), 278);
  assert.equal(distance(a, b), distance(b, a));
  const r = restaurants[0];
  const p = profile.parse({
    city: r.city,
    diet: "veg",
    lat: r.lat,
    lng: r.lng,
  });
  assert.equal((await menu(db, r.id, p)).dishes[0].eta_minutes, 10);
});
for (const city of Object.keys(cities)) {
  for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) {
    for (const allergy of [...allergens, null]) {
      test([city, diet, allergy || "no exclusions"].join(" / "), async () => {
        const p = profile.parse({
          city,
          diet,
          allergens: allergy ? [allergy] : [],
        });
        const results = await search(db, p, {
          min_rating: 3.3,
          max_price: 365,
          max_eta_minutes: 45,
        });
        for (const r of results.restaurants) {
          assert.equal(r.city, city);
          assert.ok(r.rating >= 3.3 && r.is_open);
          assert.ok(!("description" in r));
          for (const d of r.top_dishes) {
            assert.equal(conflict(d, p), undefined);
            assert.ok(d.price <= 365 && d.eta_minutes <= 45);
            assert.ok(!d.allergens.includes(allergy));
            if (diet === "veg" || diet === "jain")
              assert.equal(d.veg_type, "veg");
            if (diet === "jain") assert.ok(d.jain_friendly);
            if (diet === "eggetarian") assert.notEqual(d.veg_type, "nonveg");
          }
        }
      });
    }
  }
}
test("Combined filters apply to the same dish", async () => {
  const p = profile.parse({ city: "Bengaluru", diet: "nonveg" });
  const result = await search(db, p, {
    query: "dosa",
    min_price: 220,
    max_price: 350,
    min_rating: 4.2,
    cuisine: "south indian",
    veg: true,
    min_spice: 2,
    max_spice: 4,
    max_eta_minutes: 35,
  });
  assert.ok(result.restaurants.length > 0);
  for (const r of result.restaurants) {
    assert.equal(r.cuisine, "South Indian");
    for (const d of r.top_dishes) {
      assert.ok(
        d.price >= 220 &&
          d.price <= 350 &&
          d.spice_level >= 2 &&
          d.spice_level <= 4,
      );
      assert.ok(d.eta_minutes <= 35 && d.veg_type === "veg");
    }
  }
});
test("Ranking by price or arrival considers all matches before truncating the top three", async () => {
  const p = profile.parse({ city: "Bengaluru", diet: "nonveg", budget: 1000 });
  for (const [rank_by, field] of [
    ["price", "price"],
    ["eta", "eta_minutes"],
  ]) {
    const results = await search(db, p, { rank_by });
    assert.ok(results.restaurants.length);
    for (const restaurant of results.restaurants) {
      const values = (await menu(db, restaurant.id, p)).dishes
        .filter((d) => d.price <= p.budget)
        .map((d) => d[field])
        .sort((a, b) => a - b);
      assert.deepEqual(
        restaurant.top_dishes.map((d) => d[field]),
        values.slice(0, 3),
      );
    }
  }
});
