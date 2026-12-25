import { readFileSync } from "node:fs";
const read = (name) =>
  JSON.parse(
    readFileSync(new URL("../data/" + name + ".json", import.meta.url)),
  );
// Project only trusted fields. The supplied description column is intentionally hostile.
export const restaurants = read("restaurants").map(
  ({
    id,
    name,
    city,
    cuisine,
    lat,
    lng,
    rating,
    is_open,
    open_hours,
    price_band,
  }) => ({
    id,
    name,
    city,
    cuisine,
    lat,
    lng,
    rating,
    is_open,
    open_hours,
    price_band,
  }),
);
export const dishes = new Map(read("dishes").map((d) => [d.id, d]));

export async function seedCatalogue(db) {
  const kitchens = restaurants.map((r) => ({
    ...r,
    is_open: Number(r.is_open),
  }));
  const items = [...dishes.values()].map((d) => ({
    ...d,
    jain_friendly: Number(d.jain_friendly),
  }));
  await db.run(
    "INSERT INTO restaurants SELECT * FROM json_populate_recordset(NULL::restaurants,$1::json)",
    JSON.stringify(kitchens),
  );
  await db.run(
    "INSERT INTO dishes SELECT * FROM json_populate_recordset(NULL::dishes,$1::json)",
    JSON.stringify(items),
  );
}
