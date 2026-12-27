import { dishes as seedDishes } from "../seed.js";
import { catalogLabel } from "../catalog-label.js";
import { latestOrder } from "./orders.js";
import { meal } from "./context.js";
import { normalize, quantityWords } from "./language.js";
import { suitable } from "../policy.js";

const ask = (text) => ({ kind: "clarify", text });
const nothing =
  "I can’t verify that restriction from the menu labels. I’ve left your cart unchanged.";
import { stricter } from "../limits.js";
export { stricter };
const direct =
  /^(?:review|show|view|check|open|preview|clear|empty|my)?\s*(?:my |the )?(?:cart|order preview|checkout|check out|preview order|review order)$|^(?:remove|delete|make (?:it|that)|double|change (?:it|that) to|ek aur|one more|add another|swap|replace|switch|cancel)\b|\b(?:usual|reorder|repeat my)\b/;
const refinement =
  /\b(cheaper|faster|quickest|cheapest|fastest|those|these|other ones|same thing|what about|how about|instead|something else)\b/;
const privateTerms =
  /\b(password|otp|address|access token|api key|card number)\b/i;

function foodName(d) {
  return seedDishes.get(d.id)?.name === d.name && catalogLabel(d.name)
    ? d.name
    : "menu item";
}
function context(state, offered, cart) {
  const last = state.search;
  // Deliberately send a projection instead of the archived conversation.
  return {
    last: last && {
      dish: last.filters.query ?? "",
      cuisine: last.filters.cuisine ?? "",
      portions: last.quantity,
      sort: last.sort,
    },
    choices: (offered ?? []).map(foodName),
    cart: cart.items
      .slice(0, 5)
      .map((d) => ({ dish: foodName(d), portions: d.quantity })),
    meal: meal().name,
  };
}

// An ordinal menu question always reads the offered item again. In particular, the
// model has no spice, allergen or price fields in its context and cannot answer it.
function detailQuestion(s) {
  if (
    /\b(add|buy|order|remove|without|exclude|avoid|instead|less spicy|no|under|below)\b/.test(
      s,
    )
  )
    return;
  const ref = s.match(/\b(first|second|third|[123])(?:st|nd|rd)?\b/)?.[1];
  if (
    !/\b(how|what|which|does|is|are|tell|compare)\b/.test(s) ||
    !/\b(spic\w*|hot|cost|price|cheapest|fastest|rating|rated|take|arrive|contain\w*|allergen\w*|peanuts?|nuts?|dairy|gluten|soy|eggs?|shellfish|vegan|jain|vegetarian)\b/.test(
      s,
    )
  )
    return;
  if (
    !ref &&
    !/\b(these|those|that|it|choices|ones|options|them|cheapest|fastest|spiciest)\b/.test(
      s,
    )
  )
    return;
  return {
    position: { first: 1, second: 2, third: 3 }[ref] ?? Number(ref || 0),
    sort: /fastest/.test(s)
      ? "quick"
      : /cheapest/.test(s)
        ? "cheap"
        : /spiciest/.test(s)
          ? "spice"
          : /rated/.test(s)
            ? "rating"
            : "",
  };
}
function semanticTerms(d, plan, old) {
  const f = plan.filters;
  let proposed = normalize(d.dish || "")
    .replace(/\b(?:veg|vegetarian)\b/g, " ")
    .replace(/chowmein/g, "chow mein")
    .replace(/\s+/g, " ")
    .trim();
  if (
    /^(?:(?:something|anything) )?(?:spicy|hot|mild)(?: (?:food|meals?|dishes?|dish|snacks?))?$/.test(
      proposed,
    ) &&
    (f.min_spice != null || f.max_spice != null || d.spice)
  )
    proposed = "";
  let cuisine = f.cuisine || d.cuisine || old.cuisine;
  if (
    /^(?:indian )?(?:sweet|sweets|desserts?|mithai|meetha|sweet dish)$/.test(
      proposed,
    ) ||
    /\b(sweet tooth|mithai)\b/.test(plan.s)
  ) {
    cuisine = "Desserts";
    if (!f.query) proposed = "";
  }
  if (
    /^(?:food|meal|lunch|dinner|breakfast|snacks?|something|anything|comfort food|warm food|healthy food)$/.test(
      proposed,
    )
  )
    proposed = "";
  if (/^(?:indian|any|other)$/i.test(cuisine ?? "")) cuisine = old.cuisine;
  if (cuisine && proposed === cuisine.toLowerCase() && proposed !== "biryani")
    proposed = "";
  // Keep explicit words. A more specific model term may narrow a partial match
  // ("paneer momos" must not silently become "paneer"). Never replace chow mein.
  const direct = f.query?.split(" ") ?? [];
  const refined =
    proposed &&
    direct.every((term) => proposed.split(" ").includes(term)) &&
    proposed
      .split(" ")
      .filter((word) => !direct.includes(word))
      .every((word) => !direct.length || plan.s.split(" ").includes(word));
  return { query: (refined ? proposed : f.query) || old.query, cuisine };
}
// A Latin-script English request remains English even if the provider switches
// language based on the cuisine or city. Preserve actual Hinglish conversation.
const hindi =
  /\p{Script=Devanagari}|\b(?:aap(?:ko|ke|ka|ki)?|apko|tum(?:he)?|mujhe|mera|mere|meri|kya|kaise|kuch|khana|khaana|chahiye|pasand|haan|nahi|hai|hain|theek|karo|karein|batao|bataiye|karoge|karenge|bhai|yaar)\b/iu;
function social(d, input) {
  const text = d.reply;
  // A greeting or clarifying question cannot report commerce or request credentials.
  if (
    !text ||
    /\b(?:let me|allow me|please wait|hold on|just a (?:second|moment)|checking|looking (?:it|that) up|one moment|give me a (?:second|moment)|bear with me)\b/i.test(
      text,
    ) ||
    (hindi.test(text) &&
      !hindi.test(input) &&
      !/\b(?:in|use|speak) (?:hindi|hinglish)\b/i.test(input)) ||
    /\b(?:i['’]ll|i will|we['’]ll|we will|working on|on it|right away|taking care of|leave it to me|all set|done|placing|ordering)\b/i.test(
      text,
    ) ||
    /[₹$<>@]|\d|https?|www\.|password|key\b|code\b|otp|token|allerg|safe|guarantee|place[ds]|booked|added|ordered|cancelled|confirmed|paid|delivered|payment|success|checkout|ho gaya|kar diya/i.test(
      text,
    )
  )
    return ask("What would you like to eat, and what should I keep in mind?");
  if (d.intent === "clarify" && !/^[^?？]+[?？]$/u.test(text))
    return ask("Which dish did you have in mind?");
  return { kind: d.intent === "social" ? "chat" : "clarify", text };
}

export function fits(item, c) {
  return (
    !item.allergens.some((a) => c.avoid.includes(a)) &&
    (!c.diet || suitable(item, c.diet)) &&
    (!c.eta || item.eta_minutes <= c.eta)
  );
}

export async function currentDish(call, old) {
  const { restaurant, dishes } = await call("get_menu", {
    restaurant_id: old.restaurant_id,
  });
  const d = dishes.find((i) => i.id === old.id);
  if (
    !restaurant.is_open ||
    !d ||
    d.name !== old.name ||
    d.price !== old.price ||
    d.eta_minutes !== old.eta_minutes ||
    d.veg_type !== old.veg_type ||
    d.spice_level !== old.spice_level ||
    d.jain_friendly !== old.jain_friendly ||
    JSON.stringify(d.allergens) !== JSON.stringify(old.allergens)
  )
    return;
  return { ...d, source: restaurant.name };
}

export async function explain(offered, decision, state, cart, call) {
  if (!offered?.length || cart.revision !== state.optionRevision)
    return ask("Which dishes should I look up again?");
  const selected = decision.position
    ? [offered[decision.position - 1]]
    : offered;
  const options = [];
  for (const old of selected) {
    if (!old) return ask("Which of the listed choices did you mean?");
    const item = await currentDish(call, old);
    if (!item || !fits(item, state.optionConstraints))
      return ask("The menu changed. Which dish should I look up again?");
    if (old.requiresReplacement) item.requiresReplacement = true;
    if (old.portions) item.portions = old.portions;
    options.push(item);
  }
  if (decision.sort === "cheap") options.sort((a, b) => a.price - b.price);
  if (decision.sort === "quick")
    options.sort((a, b) => a.eta_minutes - b.eta_minutes);
  if (decision.sort === "spice")
    options.sort((a, b) => b.spice_level - a.spice_level);
  if (decision.sort === "rating") options.sort((a, b) => b.rating - a.rating);
  state.options = options;
  const details = options
    .map(
      (d) =>
        (d.portions ? d.portions + " × " : "") +
        d.name +
        " at " +
        d.source +
        " · ₹" +
        d.price * (d.portions ?? 1) +
        " · " +
        d.eta_minutes +
        " min · spice " +
        d.spice_level +
        "/5 · " +
        d.rating +
        " stars · " +
        d.veg_type +
        (d.jain_friendly ? " · Jain-friendly" : "") +
        " · " +
        (d.allergens.length
          ? "lists " + d.allergens.join(", ").replaceAll("_", " ")
          : "no allergens listed"),
    )
    .join("\n");
  return {
    kind: "options",
    text:
      (decision.sort === "spice" && options.length > 1
        ? options[0].spice_level === options.at(-1).spice_level
          ? "These are equally spicy. "
          : "Spiciest first. "
        : "") +
      details +
      (options[0].requiresReplacement
        ? "\nChoose a dish to review it before deciding whether to replace your cart."
        : "\nChoose a dish to review it in your cart."),
    revision: cart.revision,
    options,
  };
}

// Semantic proposals only refine discovery. No model output is re-parsed as a user command.
export async function guide({
  plan,
  text,
  cart,
  state,
  offered,
  infer,
  call,
  budget,
  city,
}) {
  const { s, filters: f } = plan;
  if (
    plan.resumed ||
    plan.timeOfDay ||
    direct.test(s) ||
    privateTerms.test(s) ||
    plan.unknownRestaurant ||
    plan.named ||
    /\b(swap|switch|replace)\b/.test(s)
  )
    return;
  const detail = offered && detailQuestion(s);
  if (detail) return explain(offered, detail, state, cart, call);
  if (plan.question && f.query && !plan.unresolved) return;
  const follow = Boolean(
    state.search &&
    refinement.test(s) &&
    !/\b(?:add|order|get me|buy)\b/.test(s),
  );
  // Explicit menu filters are already grounded. A provider must not turn "spicy"
  // into an unrelated dish, a guessed time limit or an invented cuisine.
  if (
    !follow &&
    !plan.unresolved &&
    !plan.question &&
    (f.min_spice != null || f.max_spice != null)
  )
    return;
  const imperative =
    /^(?:add|order|get me|give me|mujhe|bhai|ek|do|teen|[1-9]\d*)\b/.test(s);
  if (
    !plan.unresolved &&
    plan.specific &&
    !plan.browse &&
    !follow &&
    (imperative ||
      f.query ||
      (!offered &&
        !/\b(what|why|which|how|can|could|would|should|maybe|suggest|recommend|quick|light)\b/.test(
          s,
        )))
  )
    return;

  if (
    !plan.specific &&
    !plan.unresolved &&
    /^(?:something|anything|whatever|food|some food)(?: nice| good| tasty)?$/.test(
      s,
    )
  )
    return ask(
      "What kind of food are you craving, or what budget should I use?",
    );
  const response = await infer?.(text, context(state, offered, cart));
  // A clearly spoken target count can still yield a read-only edit suggestion on
  // a malformed/absent provider response. Never infer consent from that count.
  const target = s.match(
    /\b(?:set|change|increase|decrease|reduce|update) (?:the |my )?(?:number of )?(?:quantity|portions?|servings?|plates?) to (\d+|[a-z]+)(?: please)?$/,
  )?.[1];
  const count =
    target && Object.hasOwn(quantityWords, target)
      ? quantityWords[target]
      : Number(target);
  const explicit = Number.isInteger(count) && count > 0 && count <= 99;
  const decision =
    explicit && (!response || response.intent === "quantity")
      ? {
          ...(response ?? { exclude: [] }),
          intent: "quantity",
          portions: count,
        }
      : response;
  if (!decision && !follow) return;
  const d = decision ?? {
    intent: "refine",
    sort: /cheap/.test(s) ? "cheap" : /fast|quick/.test(s) ? "quick" : "",
    exclude: [],
  };
  if (d.intent === "unsupported") return { kind: "refuse", text: nothing };
  if (
    d.intent === "social" &&
    offered &&
    /\b(it|they|that|one|first|second|third|these|those)\b/.test(s)
  )
    return ask("Which menu detail would you like to check?");
  if (d.intent === "social" || d.intent === "clarify") return social(d, text);
  if (d.intent === "cart")
    return {
      kind: "cart",
      text: cart.items.length
        ? cart.items.map((i) => i.quantity + " × " + i.name).join(", ") +
          " · ₹" +
          cart.total
        : "Your cart is empty.",
      prompts: cart.items.length ? ["Review cart"] : ["Show quick food"],
    };
  if (d.intent === "track") return latestOrder(call, city);
  if (d.intent === "quantity") {
    // Keep locally grounded counts, including an explicit single portion.
    // A relative change in an indirect request needs an absolute target.
    if (/\b(?:more|extra|fewer|less|another|by)\b/.test(s) && !explicit)
      return ask("How many portions should there be in total?");
    const portions = explicit
      ? count
      : plan.explicitQuantity
        ? plan.quantity
        : d.portions;
    if (cart.items.length !== 1 || !portions)
      return ask("Which dish and how many portions would you like?");
    const item = cart.items[0];
    if (
      item.price * portions >
      Math.min(
        budget,
        plan.limit ?? Infinity,
        d.maxTotal || Infinity,
        state.constraints?.limit ?? Infinity,
      )
    )
      return {
        kind: "refuse",
        text: "That quantity exceeds your budget. I kept the cart unchanged.",
      };
    if (
      item.allergens.some(
        (a) => d.exclude.includes(a) || f.exclude_allergens.includes(a),
      ) ||
      (d.diet && !suitable(item, d.diet)) ||
      (f.diet && !suitable(item, f.diet)) ||
      item.eta_minutes >
        Math.min(d.minutes || Infinity, f.max_eta_minutes ?? Infinity)
    )
      return {
        kind: "refuse",
        text: "The dish doesn’t fit those restrictions. Your cart is unchanged.",
      };
    state.quantityOffer = {
      id: item.id,
      price: item.price,
      revision: cart.revision,
      count: portions,
    };
    return {
      kind: "clarify",
      text:
        "Change " +
        item.name +
        " to " +
        portions +
        (portions === 1 ? " portion for ₹" : " portions for ₹") +
        item.price * portions +
        "?",
      prompts: ["Make it " + portions, "No"],
    };
  }
  if (d.intent === "select" || d.intent === "compare") {
    if (
      !d.exclude.length &&
      !d.diet &&
      !d.maxTotal &&
      !d.minutes &&
      !f.diet &&
      !plan.limit &&
      !f.max_eta_minutes &&
      !/\b(no|without|allergic|avoid)\b/.test(s)
    )
      return explain(offered, d, state, cart, call);
  }
  const prior =
    d.intent === "refine" || follow || ["select", "compare"].includes(d.intent)
      ? state.search
      : null;
  if (!prior && d.intent === "refine" && !d.dish && !f.query)
    return ask("What should I look for?");
  const old = prior?.filters ?? {};
  if (prior?.named) plan.named = prior.named;
  if (old.veg_type && !f.veg_type) f.veg_type = old.veg_type;
  const { query, cuisine } = semanticTerms(d, plan, old);
  if (query) f.query = query;
  if (cuisine) f.cuisine = cuisine;
  f.exclude_allergens = [
    ...new Set([
      ...f.exclude_allergens,
      ...d.exclude,
      ...(old.exclude_allergens ?? []),
    ]),
  ];
  const diet = stricter(stricter(f.diet, d.diet), old.diet);
  if (diet) f.diet = diet;

  const eta = Math.min(
    f.max_eta_minutes ?? Infinity,
    d.minutes || Infinity,
    old.max_eta_minutes ?? Infinity,
  );
  if (Number.isFinite(eta)) f.max_eta_minutes = eta;
  if (f.min_spice == null && f.max_spice == null) {
    if (d.spice === "hot") f.min_spice = 4;
    else if (d.spice === "mild") f.max_spice = 2;
    else {
      if (old.min_spice != null) f.min_spice = old.min_spice;
      if (old.max_spice != null) f.max_spice = old.max_spice;
    }
  }
  if (old.min_rating)
    f.min_rating = Math.max(f.min_rating ?? 0, old.min_rating);
  plan.limit = Math.min(
    plan.limit ?? Infinity,
    d.maxTotal || Infinity,
    prior?.limit ?? Infinity,
  );
  plan.quantity = plan.explicitQuantity
    ? plan.quantity
    : d.portions || prior?.quantity || 1;
  if (d.sort === "quick" || /\b(faster|fastest|quickest)\b/.test(s)) {
    plan.quick = true;
    plan.cheap = false;
  } else if (d.sort === "cheap" || /\b(cheaper|cheapest)\b/.test(s)) {
    plan.quick = false;
    plan.cheap = true;
  }
  plan.browse = true;
  plan.guided = true;
  plan.specific = true;
  plan.unresolved = "";
  if (
    !f.query &&
    !f.cuisine &&
    !f.diet &&
    !plan.quick &&
    !plan.cheap &&
    !d.spice &&
    f.min_spice == null &&
    f.max_spice == null &&
    !d.maxTotal &&
    !prior &&
    !/\b(meal|food|lunch|dinner|breakfast|something|kuch)\b/.test(s)
  )
    return ask("What dish or cuisine sounds good?");
}

export function rememberSearch(plan, state, cart) {
  state.optionRevision = cart.revision;
  state.search = {
    targets: plan.targets,
    seen: plan.seen ?? [],
    names: plan.names ?? [],
    sweetness: plan.sweetness,
    named: plan.named,
    filters: { ...plan.filters },
    quantity: plan.quantity,
    limit: plan.limit,
    sort: plan.cheap ? "cheap" : plan.quick ? "quick" : "rating",
  };
}
