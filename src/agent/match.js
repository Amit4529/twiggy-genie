import { matchesDish } from "./dish.js";
import { meal } from "./context.js";
export async function candidates(plan, cart, call, replacing) {
  const { filters, named, s, quantity } = plan;
  const limit = plan.limit;
  const reserved =
    cart.total - (replacing ? replacing.price * replacing.quantity : 0);
  const max_total = Math.max(0, limit - reserved);
  if (!max_total && reserved) return [];
  const { restaurants, guidance } = await call("search_restaurants", {
    ...filters,
    max_total,
    portions: quantity,
    ...(named?.name ? { restaurant_name: named.name } : {}),
    dish_only: true,
    ...(replacing ? { exclude_dish_id: replacing.id } : {}),
    ...(plan.cheap
      ? { rank_by: "price" }
      : plan.quick
        ? { rank_by: "eta" }
        : {}),
  });
  if (!cart.items.length && !replacing) plan.guidance = guidance;
  const eligible = restaurants.filter(
    (r) =>
      (!named || named.id === r.id) &&
      (!cart.restaurant ||
        r.id === cart.restaurant.id ||
        (replacing && cart.items.length === 1)),
  );
  const time = meal();
  const preference = /breakfast/.test(s)
    ? /idli|dosa|upma|paratha/i
    : /\blight\b/.test(s)
      ? /salad|idli|sprouts|khichdi/i
      : time.match;
  let choices = eligible.flatMap((r) =>
    r.top_dishes.map((d) => ({ ...d, source: r.name })),
  );
  choices = choices.filter(
    (d) => d.id !== replacing?.id && matchesDish(d.name, filters.query),
  );
  if (filters.veg_type)
    choices = choices.filter((d) => d.veg_type === filters.veg_type);
  if (/less spicy|milder|kam spicy/.test(s) && replacing)
    choices = choices.filter((d) => d.spice_level < replacing.spice_level);
  function score(d) {
    return plan.cheap
      ? -d.price
      : plan.quick
        ? -d.eta_minutes
        : d.rating +
          (preference.test(d.name) ? (plan.timeOfDay ? 2 : 0.15) : 0) -
          d.eta_minutes * 0.003;
  }
  // If a customer asks for a named dish, prefer its standard listing over an upsell.
  const exact = (d) =>
    Number(
      !plan.cheap && !plan.quick && d.name.toLowerCase() === filters.query,
    );
  return choices.sort((a, b) => exact(b) - exact(a) || score(b) - score(a));
}
