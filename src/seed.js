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

export function seedCatalogue(db) {
  if (db.prepare("PRAGMA user_version").get().user_version >= 1) return;
  db.exec(`
 CREATE TABLE restaurants(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, cuisine TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL, rating REAL NOT NULL CHECK(rating BETWEEN 0 AND 5),
  is_open INTEGER NOT NULL CHECK(is_open IN (0,1)), open_hours TEXT NOT NULL, price_band INTEGER NOT NULL
 ) STRICT;
 CREATE INDEX restaurants_by_city ON restaurants(city,is_open,cuisine);
 CREATE TABLE dishes(
  id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL, veg_type TEXT NOT NULL CHECK(veg_type IN ('veg','egg','nonveg')),
  jain_friendly INTEGER NOT NULL CHECK(jain_friendly IN (0,1)),
  spice_level INTEGER NOT NULL CHECK(spice_level BETWEEN 0 AND 5),
  allergens TEXT NOT NULL CHECK(json_valid(allergens) AND json_type(allergens)='array'),
  price INTEGER NOT NULL CHECK(price>0), prep_minutes INTEGER NOT NULL CHECK(prep_minutes>0),
  rating REAL NOT NULL CHECK(rating BETWEEN 0 AND 5)
 ) STRICT;
 CREATE INDEX dishes_by_restaurant ON dishes(restaurant_id,price);
 `);
  const addRestaurant = db.prepare(
    "INSERT INTO restaurants VALUES (?,?,?,?,?,?,?,?,?,?)",
  );
  for (const r of restaurants)
    addRestaurant.run(
      r.id,
      r.name,
      r.city,
      r.cuisine,
      r.lat,
      r.lng,
      r.rating,
      Number(r.is_open),
      r.open_hours,
      r.price_band,
    );
  const addDish = db.prepare("INSERT INTO dishes VALUES (?,?,?,?,?,?,?,?,?,?)");
  for (const d of dishes.values())
    addDish.run(
      d.id,
      d.restaurant_id,
      d.name,
      d.veg_type,
      Number(d.jain_friendly),
      d.spice_level,
      JSON.stringify(d.allergens),
      d.price,
      d.prep_minutes,
      d.rating,
    );
  db.exec("PRAGMA user_version=1");
}
