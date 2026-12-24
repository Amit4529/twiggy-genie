import { check } from "./errors.js";
import { matchesDish } from "./dish-match.js";
import { cityName } from "./profile.js";
import { travel, distance } from "./geo.js";
import { conflict, suitable } from "./policy.js";
function kitchen(row) {
  return { ...row, is_open: !!row.is_open };
}
function item(row, minutes) {
  return {
    ...row,
    jain_friendly: !!row.jain_friendly,
    allergens: JSON.parse(row.allergens),
    eta_minutes: row.prep_minutes + minutes,
  };
}
export function restaurant(db, id, p) {
  const row = db
    .prepare("SELECT * FROM restaurants WHERE id=? AND city=?")
    .get(id, p.city);
  check(row, "RESTAURANT", "Restaurant unavailable in " + p.city + ".", 404);
  return kitchen(row);
}
export function dish(db, id, p) {
  const row = db.prepare("SELECT * FROM dishes WHERE id=?").get(id);
  check(row, "DISH", "Dish unavailable.", 404);
  const r = restaurant(db, row.restaurant_id, p);
  return item(row, travel(r, p));
}
export function menu(db, id, p) {
  const r = restaurant(db, id, p);
  const minutes = travel(r, p);
  const dishes = db
    .prepare("SELECT * FROM dishes WHERE restaurant_id=? ORDER BY id")
    .all(id)
    .map((d) => item(d, minutes))
    .filter((d) => !conflict(d, p));
  return { restaurant: r, dishes };
}
const matches = (s, q) =>
  q
    .toLowerCase()
    .trim()
    .split(/ +/)
    .every((word) => s.toLowerCase().includes(word));

export function search(db, p, f = {}) {
  const results = [];
  if (f.city?.trim() && cityName.safeParse(f.city).data !== p.city)
    return { restaurants: [] };
  const rows = db
    .prepare(
      `SELECT * FROM restaurants WHERE city=? AND rating>=? AND (is_open=1 OR ?=1) ORDER BY id`,
    )
    .all(p.city, f.min_rating ?? 0, Number(f.include_closed ?? false));
  const fetchDishes = db.prepare(
    `SELECT * FROM dishes WHERE restaurant_id=? AND price BETWEEN ? AND ? AND spice_level BETWEEN ? AND ? AND prep_minutes<=? ORDER BY id`,
  );
  for (const row of rows) {
    const r = kitchen(row);
    if (!matches(r.cuisine, f.cuisine ?? "")) continue;
    const minutes = travel(r, p);
    const items = fetchDishes
      .all(
        r.id,
        f.min_price ?? 0,
        Math.min(f.max_price ?? p.budget, p.budget),
        f.min_spice ?? 0,
        f.max_spice ?? 5,
        (f.max_eta_minutes ?? Number.MAX_SAFE_INTEGER) - minutes,
      )
      .map((d) => item(d, minutes))
      .filter(
        (d) =>
          !conflict(d, p) &&
          (!f.diet || suitable(d, f.diet)) &&
          (!f.veg_type || f.veg_type === d.veg_type) &&
          d.id !== f.exclude_dish_id &&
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
