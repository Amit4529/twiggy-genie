import { parseRequest } from "./language.js";
import { candidates } from "./match.js";
import { fits, rememberSearch, stricter } from "./model.js";
import { showOptions } from "./recommendations.js";
import { blockedSearch } from "./recovery.js";

const dessert =
  /\b(?:sweets?|desserts?|mithai|cakes?|brownie|custard|jamun|rasmalai|chikki|ice cream|pastry)\b/;
const different =
  /\b(?:alternatives?|other (?:options?|choices?|dishes|ones|suggestions?|things?|thig)|something (?:else|different)|anything else|what else|more (?:options?|choices?|like (?:these|that))|show (?:me )?more|aur (?:kuch|dikhao|batao))\b/;
const extraTerms =
  /\b(?:pizza|cake|pastry|ice cream|burger|momos?|pasta|sushi|sandwich|waffle|tacos?)\b/;
const base = (d) =>
  d.name
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, "")
    .trim();
const join = (...lists) => [...new Set(lists.flat().filter(Boolean))];

function segments(s, p, vocab) {
  const parts = s.split(/\s+(?:and|or|&|plus)\s+/);
  if (parts.length < 2) return [];
  return join(
    parts.map((part) => {
      const { filters, unresolved } = parseRequest(part, p, vocab);
      // Unknown food words are separate search terms, never an excuse to
      // silently discard part of a dish name.
      const missing = unresolved.match(extraTerms)?.[0];
      return [filters.query, missing].filter(Boolean).join(" ");
    }),
  );
}

function carry(plan, last) {
  const f = plan.filters,
    old = last.filters;
  const current = { ...f };
  Object.assign(f, old, current);
  f.exclude_allergens = join(old.exclude_allergens, current.exclude_allergens);
  f.diet = stricter(old.diet, current.diet);
  if (old.max_eta_minutes)
    f.max_eta_minutes = Math.min(
      old.max_eta_minutes,
      current.max_eta_minutes ?? Infinity,
    );
  if (old.min_rating)
    f.min_rating = Math.max(old.min_rating, current.min_rating ?? 0);
  if (old.min_spice != null)
    f.min_spice = Math.max(old.min_spice, current.min_spice ?? 0);
  if (old.max_spice != null)
    f.max_spice = Math.min(old.max_spice, current.max_spice ?? 5);
  plan.limit = Math.min(plan.limit ?? Infinity, last.limit);
  if (!plan.explicitQuantity) plan.quantity = last.quantity;
  plan.named ??= last.named;
  plan.cheap ||= last.sort === "cheap" && !plan.quick;
  plan.quick ||= last.sort === "quick" && !plan.cheap;
  plan.seen = last.seen ?? [];
  plan.names = last.names ?? [];
  plan.sweetness = last.sweetness;
}

// Split independent targets before a language model can combine them into
// one dish. Reuse search constraints only for explicit follow-ups.
export function relatedRequest(plan, last, p, vocab) {
  const { s, filters: f } = plan;
  if (
    plan.resumed ||
    plan.unknownRestaurant ||
    /\b(?:swap|replace|remove|delete|cancel|clear|switch|reorder|my usual)\b/.test(
      s,
    )
  )
    return;
  const more = different.test(s);
  const pastry = s
    .match(/\b(?:cakes?|pastry|ice cream)\b/)?.[0]
    ?.replace("cakes", "cake");
  const sweet = !plan.named && dessert.test(s);
  if (
    (sweet || more) &&
    /\b(?:sugar[- ]free|no sugar|diabetic|without sugar|unsweetened)\b/.test(s)
  )
    return "The menu doesn’t list sugar content, so I can’t verify that requirement. Your cart is unchanged.";
  if (
    sweet &&
    /\b(?:no|skip|avoid|without|not|don't want) (?:cake|desserts?|sweets?)\b/.test(
      s,
    )
  )
    return "Which other dish would you like? I haven’t changed your cart.";
  if (
    more &&
    /\b(?:without|free of|allergic to|avoid|except|skip|no)\b/.test(
      s.replace(/^no (?:and )?(?=something|anything|show|other|what|more)/, ""),
    ) &&
    !/\b(?:nonveg|meat|spice|chilli|heat|eggs?|peanuts?|nuts?|milk|dairy|gluten|soy|shellfish|wheat)\b/.test(
      s,
    )
  )
    return "Which dish or ingredient should I exclude? I haven’t changed the cart.";
  const terms = segments(s, p, vocab);
  if (terms.some((q) => q.length > 128))
    return "Which shorter dish name should I check?";
  if (terms.length > 3) return "Which three dishes should I compare first?";
  if (terms.length > 1) {
    if (more && last) carry(plan, last);
    if (
      plan.explicitQuantity ||
      /\b\d+ (?!rs|rupees|min)\w+/.test(
        s.replace(/\b(?:under|up to|below|within) \d+/g, ""),
      )
    )
      return "I can compare those dishes one at a time. Which dish and quantity should I start with?";
    plan.targets = terms;
    delete f.query;
  } else if (more && !last && !sweet && !f.query && !f.cuisine) {
    return "Which dish or cuisine would you like alternatives for?";
  } else if (more && last) {
    const query = f.query;
    carry(plan, last);
    if (!query && !sweet) plan.targets = last.targets;
    if (sweet && !query) delete f.query;
    plan.more = true;
  } else {
    const simpleSweet =
      sweet &&
      /\b(?:sweet|sweets|desserts?)\b/.test(s) &&
      (!plan.unresolved ||
        /^(?:sweet|sweet but not too sweet|but not too sweet|not too sweet|sweet tooth)$/.test(
          plan.unresolved,
        )) &&
      (plan.browse ||
        /\b(?:sweet|craving|want|looking|some|something|feel like)\b/.test(s));
    if (!pastry && !simpleSweet) return;
  }
  if (!plan.targets && sweet) {
    f.cuisine = "Desserts";
    if (pastry) f.query = join(f.query?.split(" ") ?? [], pastry).join(" ");
    if (/\b(?:less|not (?:too |very )?|mildly |lightly )\s*sweet\b/.test(s))
      plan.sweetness = true;
  }
  plan.related = true;
  plan.browse = plan.specific = plan.guided = true;
  plan.unresolved = "";
}

function selectGroups(groups, seenNames) {
  const result = [];
  const all = groups.flat();
  const names = new Set(seenNames);
  const add = (d) => {
    if (!d || result.length === 3 || result.some((x) => x.id === d.id)) return;
    result.push(d);
    names.add(base(d));
  };
  for (const group of groups)
    add(group.find((d) => !names.has(base(d))) ?? group[0]);
  for (const item of all) if (!names.has(base(item))) add(item);
  for (const item of all) add(item);
  return result;
}

export async function relatedOptions(
  plan,
  state,
  cart,
  constraints,
  call,
  profile,
) {
  const { city } = profile;
  const { filters, quantity, limit, targets, seen = [], names = [] } = plan;
  const cartConflict = cart.items.some((d) => !fits(d, constraints));
  async function find(query) {
    const probe = {
      ...plan,
      filters: { ...filters, query, exclude_dish_ids: seen },
    };
    const matches = await candidates(probe, { items: [], total: 0 }, call);
    const cards = matches.map((d) => ({
      ...d,
      ...(cart.items.length &&
      (cartConflict ||
        d.restaurant_id !== cart.restaurant.id ||
        cart.total + d.price * quantity > limit)
        ? { requiresReplacement: true }
        : {}),
    }));
    return { cards, guidance: probe.guidance };
  }
  const notes = [];
  const groups = [];
  let reason;
  for (const query of targets ?? [filters.query]) {
    const { cards, guidance } = await find(query);
    if (cards.length) groups.push(cards);
    else if (guidance?.code === "NOT_LISTED")
      notes.push(
        "I couldn’t find " + (query ?? filters.cuisine) + " in " + city + ".",
      );
    else if (guidance?.code === "BUDGET" || guidance?.code === "ETA")
      notes.push(guidance.message);
    else if (query)
      notes.push(
        "I found no " +
          (seen.length ? "more " : "") +
          "matches for " +
          query +
          " with these filters.",
      );
    reason = guidance;
    if (
      !cards.length &&
      !targets &&
      query &&
      filters.cuisine === "Desserts" &&
      !/\b(?:only|no substitutes?|don'?t substitute)\b/.test(plan.s)
    ) {
      delete filters.query;
      const related = await find();
      groups.push(related.cards);
      reason = related.guidance;
    }
  }
  rememberSearch(plan, state, cart);
  const choices = selectGroups(groups, names);
  if (plan.sweetness && !plan.more)
    notes.push(
      "The menu doesn’t list sweetness levels, so I can’t verify how sweet these are.",
    );
  if (!choices.length) {
    if (!targets && !seen.length && reason && reason.code !== "FILTERS")
      return blockedSearch(state, plan, profile, cart, reason);
    const what =
      targets?.join(", ") || filters.query || filters.cuisine || "dishes";
    notes.push(
      "I found no " +
        (seen.length ? "more " : "") +
        "matches for " +
        what +
        " within ₹" +
        limit +
        " and your filters. Your cart is unchanged.",
    );
    return { kind: "refuse", text: notes.join(" "), revision: cart.revision };
  }
  if (targets)
    notes.push(
      "I checked each dish separately. Choose one to review. Each cart uses one restaurant.",
    );
  else
    notes.push(
      (filters.cuisine === "Desserts"
        ? "Here are dessert options"
        : "Here are other matches") +
        " within ₹" +
        limit +
        ". Choose one to review.",
    );
  if (choices.some((d) => d.requiresReplacement))
    notes.push("I’ll ask before replacing your current cart.");
  return showOptions(state, plan, constraints, choices, notes.join(" "));
}
