import { catalogLabel } from "./catalog-label.js";
import { check } from "./errors.js";
import { matchesDish } from "./dish-match.js";
import { allergens, cityName } from "./profile.js";
import { travel, distance } from "./geo.js";
import { conflict, suitable } from "./policy.js";
function kitchen(row) {
  const { id, name, city, cuisine, lat, lng, rating, open_hours, price_band } =
    row;
  return {
    id,
    name,
    city,
    cuisine,
    lat,
    lng,
    rating,
    price_band,
    open_hours: /^\d{2}:\d{2}-\d{2}:\d{2}$/.test(open_hours)
      ? open_hours
      : "Hours unavailable",
    is_open: !!row.is_open,
  };
}
function item(row, minutes) {
  const {
    id,
    restaurant_id,
    name,
    price,
    prep_minutes,
    rating,
    veg_type,
    spice_level,
  } = row;
  const listed = JSON.parse(row.allergens);
  if (!Array.isArray(listed) || listed.some((a) => !allergens.includes(a)))
    return null;
  return {
    id,
    restaurant_id,
    name,
    price,
    prep_minutes,
    rating,
    veg_type,
    spice_level,
    jain_friendly: !!row.jain_friendly,
    allergens: listed,
    eta_minutes: row.prep_minutes + minutes,
  };
}
export async function restaurant(db, id, p) {
  const row = await db.get(
    "SELECT * FROM restaurants WHERE id=$1 AND city=$2",
    id,
    p.city,
  );
  check(
    row && catalogLabel(row.name) && catalogLabel(row.cuisine),
    "RESTAURANT",
    "Restaurant unavailable in " + p.city + ".",
    404,
  );
  return kitchen(row);
}
export async function dish(db, id, p) {
  return (await loadCartItems(db, [id]))(id, p).d;
}
// One round trip for all cart lines. A locked quote cannot be repriced or
// have its kitchen closed while the checkout transaction is committing.
export async function loadCartItems(db, ids) {
  const rows = ids.length
    ? await db.all(
        "SELECT d.*,row_to_json(r)::text AS kitchen FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE d.id=ANY($1::text[]) FOR SHARE OF d,r",
        ids,
      )
    : [];
  const products = new Map(
    rows.map((row) => [row.id, { ...row, kitchen: JSON.parse(row.kitchen) }]),
  );
  return (id, p) => {
    const row = products.get(id);
    check(row && catalogLabel(row.name), "DISH", "Dish unavailable.", 404);
    check(
      row.kitchen.city === p.city &&
        catalogLabel(row.kitchen.name) &&
        catalogLabel(row.kitchen.cuisine),
      "RESTAURANT",
      "Restaurant unavailable in " + p.city + ".",
      404,
    );
    const r = kitchen(row.kitchen);
    const live = item(row, travel(r, p));
    check(
      live,
      "DISH",
      "This item has incomplete allergen information and is unavailable.",
      404,
    );
    return { d: live, kitchen: r };
  };
}
export async function menu(db, id, p) {
  const r = await restaurant(db, id, p);
  const minutes = travel(r, p);
  const dishes = (
    await db.all("SELECT * FROM dishes WHERE restaurant_id=$1 ORDER BY id", id)
  )
    .map((d) => item(d, minutes))
    .filter((d) => d && catalogLabel(d.name) && !conflict(d, p));
  return { restaurant: r, dishes };
}
const matches = (s, q) =>
  q
    .toLowerCase()
    .trim()
    .split(/ +/)
    .every((word) => s.toLowerCase().includes(word));

export async function search(db, p, f = {}) {
  const results = [];
  if (f.city?.trim() && cityName.safeParse(f.city).data !== p.city)
    return { restaurants: [] };
  const rows = await db.all(
    `SELECT * FROM restaurants WHERE city=$1 AND rating>=$2 AND (is_open=1 OR $3=1) ORDER BY id`,
    p.city,
    f.min_rating ?? 0,
    Number(f.include_closed ?? false),
  );

  const byKitchen = new Map();
  if (rows.length) {
    const offers = await db.all(
      "SELECT * FROM dishes WHERE restaurant_id=ANY($1::text[]) AND price BETWEEN $2::bigint AND $3::bigint AND spice_level BETWEEN $4 AND $5 ORDER BY id",
      rows.map((r) => r.id),
      f.min_price ?? 0,
      Math.min(f.max_price ?? p.budget, p.budget),
      f.min_spice ?? 0,
      f.max_spice ?? 5,
    );
    for (const d of offers) {
      if (!byKitchen.has(d.restaurant_id)) byKitchen.set(d.restaurant_id, []);
      byKitchen.get(d.restaurant_id).push(d);
    }
  }
  for (const row of rows) {
    if (
      !catalogLabel(row.name) ||
      !catalogLabel(row.cuisine) ||
      (f.restaurant_name &&
        row.name.toLowerCase() !== f.restaurant_name.trim().toLowerCase())
    )
      continue;
    const r = kitchen(row);
    if (!matches(r.cuisine, f.cuisine ?? "")) continue;
    const minutes = travel(r, p);
    const items = (byKitchen.get(r.id) ?? [])
      .filter(
        (d) =>
          !f.max_eta_minutes || d.prep_minutes + minutes <= f.max_eta_minutes,
      )
      .map((d) => item(d, minutes))
      .filter(
        (d) =>
          d &&
          catalogLabel(d.name) &&
          !conflict(d, p) &&
          (!f.diet || suitable(d, f.diet)) &&
          (!f.veg_type || f.veg_type === d.veg_type) &&
          d.id !== f.exclude_dish_id &&
          !f.exclude_dish_ids?.includes(d.id) &&
          (!f.dish_only || matchesDish(d.name, f.query)) &&
          (!f.veg || suitable(d, "veg")) &&
          !d.allergens.some((a) => f.exclude_allergens?.includes(a)) &&
          matches([r.cuisine, r.name, d.name].join(" "), f.query ?? ""),
      );
    if (!items.length) continue;
    // Rank every match before selecting the three examples shown per restaurant.
    const sorted = items.sort((a, b) => {
      const first =
        f.rank_by === "price"
          ? a.price - b.price
          : f.rank_by === "eta"
            ? a.eta_minutes - b.eta_minutes
            : 0;
      return first || b.rating - a.rating || a.price - b.price;
    });
    const cheapest = items.reduce((a, b) =>
      b.price < a.price ||
      (b.price === a.price && b.eta_minutes < a.eta_minutes)
        ? b
        : a,
    );
    const featured = f.rank_by === "eta" ? sorted[0] : cheapest;
    results.push({
      ...r,
      distance_km: +distance(p, r).toFixed(2),
      min_price: cheapest.price,
      eta_minutes: featured.eta_minutes,
      offer: {
        dish_id: featured.id,
        price: featured.price,
        eta_minutes: featured.eta_minutes,
      },
      matches: items.length,
      top_dishes: sorted.slice(0, 3),
    });
  }
  const rank =
    f.rank_by === "price"
      ? "min_price"
      : f.rank_by === "eta"
        ? "eta_minutes"
        : null;
  return {
    restaurants: results.sort(
      (a, b) =>
        Number(b.is_open) - Number(a.is_open) ||
        (rank ? a[rank] - b[rank] : 0) ||
        b.rating - a.rating ||
        a.eta_minutes - b.eta_minutes ||
        a.id.localeCompare(b.id),
    ),
  };
}
