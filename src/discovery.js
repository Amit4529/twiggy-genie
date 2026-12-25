import { search } from "./catalog.js";
import { cityName } from "./profile.js";
import { draft, stricter } from "./limits.js";
import { catalogLabel } from "./catalog-label.js";

async function missingRestaurant(db, p, name) {
  const rows = (
    await db.all(
      "SELECT id,name,city,is_open FROM restaurants WHERE city=$1",
      p.city,
    )
  ).filter((r) => catalogLabel(r.name));
  const exact = rows.find(
    (r) => r.name.toLowerCase() === name.trim().toLowerCase(),
  );
  if (exact) return;
  const number = name.trim().match(/\b\d+$/)?.[0];
  const possible =
    number &&
    rows.filter((r) => r.is_open && r.name.split(" ").at(-1) === number);
  const suggestion = possible?.length === 1 ? possible[0] : null;
  return {
    code: "UNKNOWN_RESTAURANT",
    message:
      `That restaurant isn’t listed in ${p.city}.` +
      (suggestion
        ? ` The listing with that number is ${suggestion.name}. Would you like to see its menu?`
        : " Check the name or choose another restaurant."),
    ...(suggestion && {
      suggested_restaurant: { id: suggestion.id, name: suggestion.name },
    }),
  };
}

// A diagnostic quote can explain a limit, but must never add a product or
// return over-budget choices as eligible. Keep dietary restrictions on quotes.
export async function discover(db, u, args) {
  const p = u.profile,
    active = await draft(db, u);
  const { portions = 1, max_total, ...filters } = args;
  const total = Math.min(
    p.budget,
    active.limit ?? Infinity,
    max_total ?? Infinity,
    (filters.max_price ?? Infinity) * portions,
  );
  const f = {
    ...filters,
    diet: stricter(filters.diet, active.diet),
    exclude_allergens: [
      ...new Set([...(filters.exclude_allergens ?? []), ...active.avoid]),
    ],
    max_price: Math.floor(total / portions),
  };
  const blocked = (code, message, more = {}) => ({
    restaurants: [],
    guidance: { code, message, limit: total, portions, ...more },
  });
  if (f.city?.trim() && cityName.safeParse(f.city).data !== p.city)
    return blocked(
      "CITY",
      `Your delivery city is ${p.city}. Change your delivery preferences before ordering elsewhere.`,
    );
  if (f.restaurant_name) {
    const missing = await missingRestaurant(db, p, f.restaurant_name);
    if (missing) return blocked(missing.code, missing.message, missing);
  }
  const result = await search(db, p, f);
  if (result.restaurants.length) return result;

  const cheapest = async (g) =>
    (
      await search(
        db,
        { ...p, budget: Number.MAX_SAFE_INTEGER },
        { ...g, rank_by: "price", max_price: undefined, include_closed: false },
      )
    ).restaurants[0];
  const cost = (r) => {
    const minimum = r.min_price * portions;
    return {
      minimum_total: minimum,
      shortfall: Math.max(0, minimum - total),
      affordable_portions: Math.min(99, Math.floor(total / r.min_price)),
    };
  };
  const exact = await cheapest(f);
  if (exact && exact.min_price * portions > total) {
    const quote = cost(exact);
    return blocked(
      "BUDGET",
      `The lowest price I found for ${portions} × ${exact.top_dishes[0].name} at ${exact.name} is ₹${quote.minimum_total}. That’s ₹${quote.shortfall} above the ₹${total} limit.` +
        (quote.affordable_portions
          ? ` Up to ${quote.affordable_portions} fit.`
          : "") +
        (quote.minimum_total > 2000
          ? " Orders above ₹2,000 require two confirmations."
          : ""),
      quote,
    );
  }
  if (f.max_eta_minutes) {
    const fastest = (
      await search(db, p, {
        ...f,
        max_eta_minutes: undefined,
        rank_by: "eta",
        include_closed: false,
      })
    ).restaurants[0];
    if (fastest)
      return blocked(
        "ETA",
        `The fastest match I found is ${fastest.top_dishes[0].name} at ${fastest.name} in ${fastest.eta_minutes} min for ₹${fastest.offer.price * portions}. Your limit is ${f.max_eta_minutes} min.`,
        { minimum_eta: fastest.eta_minutes },
      );
  }

  // Catalogue presence is independent of the user's profile. Only a boolean
  // escapes this check. Never put an excluded item in the suggestions.
  const presence = {
    query: f.query,
    dish_only: f.dish_only,
    cuisine: f.cuisine,
    restaurant_name: f.restaurant_name,
    include_closed: true,
  };
  const all = (
    await search(
      db,
      { ...p, diet: "nonveg", allergens: [], budget: Number.MAX_SAFE_INTEGER },
      presence,
    )
  ).restaurants;
  if (all.length && !all.some((r) => r.is_open))
    return blocked(
      "CLOSED",
      "The matching restaurants are closed. Try a different kitchen or check again later.",
    );
  if (!all.length && (f.query || f.cuisine || f.restaurant_name)) {
    const where = f.restaurant_name
      ? "at " + f.restaurant_name + " in " + p.city
      : "in " + p.city;
    const target =
      [f.cuisine, f.query].filter(Boolean).join(" ") || "that selection";
    const why = `No listing for ${target} ${where}. A higher budget alone won’t make it available.`;
    const alt = await cheapest({
      ...f,
      query: undefined,
      cuisine: f.query ? f.cuisine : undefined,
    });
    if (!alt)
      return blocked(
        "NOT_LISTED",
        why + " No other dishes fit the remaining filters.",
      );
    const q = cost(alt);
    const altText = q.shortfall
      ? `The cheapest eligible alternative costs ₹${q.minimum_total}${portions > 1 ? " for " + portions + " portions (₹" + alt.min_price + " each)" : ""}. That’s ₹${q.shortfall} above ₹${total}.` +
        (q.affordable_portions
          ? ` Up to ${q.affordable_portions} portions fit.`
          : "")
      : f.cuisine && !f.query
        ? `Other cuisines have options within ₹${total}. Would you like to explore other cuisines?`
        : `Other dishes fit the ₹${total} limit for ${portions} portion${portions === 1 ? "" : "s"}. Ask to see alternatives.`;
    return blocked("NOT_LISTED", why + " " + altText, { alternative: q });
  }
  if (
    all.length &&
    !(await cheapest({
      ...presence,
      include_closed: false,
      veg_type: f.veg_type,
      veg: f.veg,
      diet: f.diet,
      exclude_allergens: f.exclude_allergens,
    }))
  ) {
    const exclusions = [...new Set([...p.allergens, ...f.exclude_allergens])];
    const diet = stricter(p.diet, f.diet);
    if (f.veg_type === "nonveg" && diet !== "nonveg")
      return blocked(
        "DIETARY",
        `Non-veg food conflicts with your ${diet} diet. I’ll keep your restrictions. Which vegetarian dish should I check in ${p.city}?`,
      );
    const details = [
      diet === "nonveg" ? "" : diet + " diet",
      f.veg_type ? f.veg_type + " dish" : "",
      f.veg ? "vegetarian dishes" : "",
      exclusions.length
        ? "excluding listed " + exclusions.join(", ").replaceAll("_", " ")
        : "",
    ]
      .filter(Boolean)
      .join(", ");
    return blocked(
      "DIETARY",
      `I found no open matching dishes in ${p.city} compatible with your restrictions (${details}). Changing the budget won’t resolve this conflict. I’ll keep these exclusions. Try a different dish.`,
    );
  }
  return blocked(
    "FILTERS",
    `No open menu in ${p.city} matches all of your filters within ₹${total}. Check the dish or timing. Diet and allergen exclusions still apply.`,
  );
}
