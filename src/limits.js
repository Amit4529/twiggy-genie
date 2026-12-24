import { atomic } from "./db.js";
import { check } from "./errors.js";
import { suitable } from "./policy.js";

export function stricter(a, b) {
  const diets = ["jain", "veg", "eggetarian", "nonveg"];
  return !a ? b : !b || diets.indexOf(a) < diets.indexOf(b) ? a : b;
}

// The active draft belongs to the diner and delivery city. A browser refresh,
// a different MCP client or an expired chat session must not drop a disclosure.
export function draft(db, u) {
  const row = db
    .prepare(
      "SELECT constraints_json FROM order_limits WHERE owner=? AND city=?",
    )
    .get(u.id, u.profile.city);
  return row ? JSON.parse(row.constraints_json) : { avoid: [] };
}

export function mergeDraft(saved, input) {
  return {
    avoid: [...new Set([...saved.avoid, ...input.avoid])].sort(),
    diet: stricter(saved.diet, input.diet),
    limit:
      input.limit === undefined
        ? saved.limit
        : input.revise || saved.limit === undefined
          ? input.limit
          : Math.min(saved.limit, input.limit),
  };
}
function storeDraft(db, u, next) {
  db.prepare(
    "INSERT OR REPLACE INTO order_limits(owner,city,constraints_json) VALUES(?,?,?)",
  ).run(u.id, u.profile.city, JSON.stringify(next));
  db.prepare("DELETE FROM previews WHERE owner=?").run(u.id);
}

export function restrict(db, u, input) {
  if (!input.avoid.length && !input.diet && input.limit === undefined)
    return draft(db, u);
  return atomic(db, () => {
    const saved = draft(db, u);
    const next = mergeDraft(saved, input);
    if (JSON.stringify(saved) !== JSON.stringify(next)) storeDraft(db, u, next);
    return next;
  });
}

export function endDraft(db, u) {
  db.prepare("DELETE FROM order_limits WHERE owner=? AND city=?").run(
    u.id,
    u.profile.city,
  );
}

export function checkDraft(db, u, cart, quotedLimit) {
  const active = draft(db, u);
  check(
    !active.limit || cart.total <= active.limit,
    "BUDGET",
    "This cart exceeds your requested ₹" +
      active.limit +
      " limit. Reduce the quantity or explicitly change the budget.",
  );
  for (const d of cart.items) {
    check(
      !active.diet || suitable(d, active.diet),
      "DIET",
      d.name +
        " conflicts with your requested diet. Remove it before checkout.",
    );
    const hit = d.allergens.find((a) => active.avoid.includes(a));
    check(
      !hit,
      "ALLERGEN",
      d.name + " lists " + hit + ". Remove it before checkout.",
    );
  }
  // Persist a dish-specific cap in the same transaction as the successful
  // cart edit. A failed lookup must leave the previous order budget intact.
  if (quotedLimit < Math.min(active.limit ?? Infinity, u.profile.budget)) {
    storeDraft(db, u, { ...active, limit: quotedLimit });
  }
}

export function verifyQuote(cart, { guard: g, dish_id } = {}) {
  if (!g) return;
  const line = cart.items.find((i) => i.id === dish_id);
  check(
    (g.expected_price === undefined || line?.price === g.expected_price) &&
      (g.max_total === undefined || cart.total <= g.max_total) &&
      (g.max_eta_minutes === undefined ||
        cart.eta_minutes <= g.max_eta_minutes) &&
      (g.min_spice === undefined || line?.spice_level >= g.min_spice) &&
      (g.max_spice === undefined || line?.spice_level <= g.max_spice) &&
      cart.items.every(
        (i) =>
          (!g.diet || suitable(i, g.diet)) &&
          !i.allergens.some((a) => g.exclude_allergens?.includes(a)),
      ),
    "CHANGED",
    "The menu or cart changed. Please check the new price and restrictions.",
    409,
  );
}
