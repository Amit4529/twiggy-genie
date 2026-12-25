import { candidates } from "./match.js";
import { fits, stricter } from "./model.js";
import { offerSwitch } from "./conversation.js";

const empty = { total: 0, items: [] };
function spiceLabel({ min_spice: low, max_spice: high }) {
  if (low == null && high == null) return "";
  if (low === 4 && high == null) return "spicy (4–5/5)";
  if (low === 5 && high == null) return "extra spicy (5/5)";
  const a = low ?? 0,
    b = high ?? 5;
  return "spice " + (a === b ? a : a + "–" + b) + "/5";
}

export function showOptions(
  state,
  plan,
  constraints,
  choices,
  text,
  replace = false,
) {
  const options = choices.slice(0, 3).map((d) => ({
    ...d,
    ...(replace && { requiresReplacement: true }),
    ...(plan.quantity > 1 && { portions: plan.quantity }),
  }));
  state.options = options;
  if (state.search) {
    state.search.seen = [
      ...new Set([...(state.search.seen ?? []), ...options.map((d) => d.id)]),
    ].slice(-600);
    state.search.names = [
      ...new Set([
        ...(state.search.names ?? []),
        ...options.map((d) =>
          d.name
            .toLowerCase()
            .replace(/\s*\([^)]*\)/g, "")
            .trim(),
        ),
      ]),
    ].slice(-600);
  }
  state.optionQuantity = plan.quantity;
  state.optionLimit = plan.limit;
  state.optionConstraints = constraints;
  return { kind: "options", text, options, revision: state.optionRevision };
}

export function cartConflict(cart, c) {
  for (const d of cart.items) {
    const allergen = d.allergens.find((a) => c.avoid.includes(a));
    if (allergen)
      return `${d.name} lists ${allergen.replaceAll("_", " ")}, which you asked to avoid.`;
    if (c.eta && d.eta_minutes > c.eta)
      return `${d.name} takes ${d.eta_minutes} min, beyond your ${c.eta} min limit.`;
    if (!fits(d, c)) return `${d.name} conflicts with your ${c.diet} diet.`;
  }
}

export const spiceQuestion =
  /^(?:what(?:'s| is| are) (?:the |its |their )?spice levels?|how spicy (?:is it|are they))$/;
export const whyReplace =
  /^(?:why|why not|why (?:can't|cannot) (?:you|i|we) (?:just )?add (?:it|this|that)|why (?:replace|switch)(?: (?:the |my )?cart)?|why (?:are you replacing|do i (?:have|need) to replace) (?:it|(?:the |my )?cart))$/;
export function replacementReason(cart, limit, constraints) {
  const remaining = limit - cart.total;
  const budget =
    remaining < 0
      ? `That already exceeds the ₹${limit} limit.`
      : `You have ₹${remaining} left of ₹${limit}.`;
  const problem =
    cartConflict(cart, constraints) ?? "I found no matching add-on there.";
  return `Your ₹${cart.total} cart is from ${cart.restaurant.name}. ${budget} ${problem} Each order can use only one restaurant.`;
}

// A full-order search is read-only and uses the same filters, including any
// tighter spoken budget. Never offer to discard the cart for a single-line swap.
export async function replacements(plan, cart, call, state, constraints, city) {
  const matches = await candidates(plan, empty, call);
  if (!matches.length) return;
  const specificOrder =
    plan.filters.query &&
    !plan.unresolved &&
    (!plan.browse || (plan.guided && /\b(?:order|add|get me)\b/.test(plan.s)));
  if (specificOrder)
    return offerSwitch(matches[0], plan.quantity, cart, state, constraints);
  const spice =
    plan.filters.min_spice != null || plan.filters.max_spice != null;
  const intro = replacementReason(cart, plan.limit, constraints);
  const best = matches[0];
  const pick = `${plan.quantity} × ${best.name} at ${best.source} for ₹${best.price * plan.quantity} (${best.eta_minutes} min${spice ? ", spice " + best.spice_level + "/5" : ""})`;
  // Keep explicit price/time ordering. Otherwise show different dishes before
  // spending more than one card on the same dish from another restaurant.
  const names = new Set();
  const distinct = matches.filter((d) => {
    const name = d.name
      .toLowerCase()
      .replace(/\s*\([^)]*\)/g, "")
      .trim();
    if (names.has(name)) return false;
    names.add(name);
    return true;
  });
  const choices =
    plan.quick || plan.cheap
      ? matches
      : [...new Set([...distinct, ...matches])];
  return showOptions(
    state,
    plan,
    constraints,
    choices,
    `${intro} My top pick in ${city} is ${pick}. Choose a dish to review it before deciding whether to replace your cart.`,
    true,
  );
}

// Only diagnose a single relaxed bound at a time. Evidence outside the request
// may explain a refusal, but it must never become a selectable offer.
export async function noMatch(plan, p, call, swap) {
  const { filters: f, limit, quantity, named } = plan;
  const where = named ? "at " + named.name + " in " + p.city : "in " + p.city;
  const diet = stricter(p.diet, f.diet);
  const labels = [
    f.query,
    f.cuisine,
    spiceLabel(f),
    f.veg_type === "nonveg" ? "non-veg" : "",
    diet === "nonveg" ? "" : diet === "veg" ? "vegetarian" : diet,
    f.exclude_allergens.length
      ? "exclude " +
        f.exclude_allergens.join(", ").replaceAll("_", " ") +
        " on menu labels"
      : "",
    f.min_rating ? "minimum restaurant rating " + f.min_rating : "",
    f.max_eta_minutes ? "within " + f.max_eta_minutes + " min" : "",
    quantity > 1 ? quantity + " portions" : "",
    "up to ₹" + limit + " total",
  ].filter(Boolean);
  const intro = `I couldn’t find ${swap ? "a swap that fits your cart" : "a match"} ${where} (${labels.join(" · ")}).`;
  const refusal = (reason) => ({
    kind: "refuse",
    text: `${intro} Your cart is unchanged. ${reason}`,
  });
  if (swap) return refusal("Which other dish should I check for the swap?");
  if (f.veg_type === "nonveg" && diet !== "nonveg")
    return refusal(
      `Non-veg dishes conflict with your ${diet} diet. Which vegetarian dish should I look for?`,
    );
  if (f.max_eta_minutes) {
    const { max_eta_minutes, ...filters } = f;
    const [fast] = await candidates(
      { ...plan, filters, quick: true, cheap: false },
      empty,
      call,
    );
    if (fast && fast.eta_minutes > max_eta_minutes)
      return refusal(
        `The fastest match I found is ${fast.name} at ${fast.source} in ${fast.eta_minutes} min for ₹${fast.price * quantity}. If that works, ask for delivery within ${fast.eta_minutes} minutes.`,
      );
  }
  if (limit < p.budget || quantity > 1) {
    const [cheap] = await candidates(
      { ...plan, limit: p.budget, quantity: 1, quick: false, cheap: true },
      empty,
      call,
    );
    if (cheap && cheap.price * quantity > limit) {
      const total = cheap.price * quantity;
      const next =
        total > p.budget
          ? "Try fewer portions to stay within your profile budget."
          : "You can set a new budget or ask for a different dish.";
      return refusal(
        `The lowest price I found is ₹${total} for ${quantity} × ${cheap.name} at ${cheap.source}. ${next}`,
      );
    }
  }
  return refusal(
    named
      ? "Try the same request without a restaurant name to search across " +
          p.city +
          "."
      : "Which other dish or cuisine should I check?",
  );
}
