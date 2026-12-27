import { count } from "./language.js";
import { currentDish, fits } from "./model.js";

// Match whole commands. A question, a condition or an extra food name must
// never be discarded to make a sentence look like a direct cart edit.
const choose =
  /^(?:(?:add|order|choose|pick|take|go with|i'll take|i want|give me) )?(?:([a-z]+|\d+) (?:portions? |plates? |servings? )?of )?(?:the )?(?:option |choice |number )?(first|second|third|[123])(?: one| option)?(?: please)?$/;

export function choiceRequest(s) {
  const match = choose.exec(s);
  if (!match) return;
  const position =
    { first: 1, second: 2, third: 3 }[match[2]] ?? Number(match[2]);
  const quantity = match[1] ? count(match[1]) : undefined;
  return { position, quantity };
}

export function portionEdit(s) {
  const words = s.replace(/^please /, "").replace(/(?: and)? please$/, "");
  const plus =
    words.match(
      /^(?:add |give me )?([a-z]+|\d+) more(?: portions?| plates?| servings?)?$/,
    ) ??
    words.match(
      /^(?:increase|raise|bump) (?:it|that|(?:the )?quantity) (?:up )?by ([a-z]+|\d+)$/,
    );
  const minus =
    words.match(/^take ([a-z]+|\d+) off(?: (?:that|it|the order))?$/) ??
    words.match(
      /^(?:reduce|decrease|lower) (?:it|that|(?:the )?quantity) by ([a-z]+|\d+)$/,
    );
  const set = words.match(
    /^(?:make (?:it|that)|change (?:it|that) to) ([a-z]+|\d+)(?: portions?| plates?| servings?)?$/,
  );
  const amount = (plus ?? minus ?? set)?.[1];
  if (!amount) return;
  const quantity = count(amount);
  if (!Number.isSafeInteger(quantity)) return;
  return { mode: plus ? "increase" : minus ? "remove" : "set", quantity };
}

export function lineAnswer(s, query) {
  if (!query) return false;
  const words = s
    .replace(/^(?:the |just the )/, "")
    .replace(/(?: and)? please$/, "");
  return words === query;
}

// An explicit reference to the cards narrows the displayed set in place.
// For free-form discovery, the ordinary search/refinement path still applies.
export async function filterCards(plan, offered, state, cart, call) {
  const { s, filters: f } = plan;
  if (
    !offered?.length ||
    !/^(?:(?:show|keep|filter)(?: me)? )?(?:only )?(?:the ones|those|these|options|the options|ones)(?: that (?:can )?(?:arrive|take))? (?:under|within|below|before|in|up to|at most|less than|no more than) \d+(?: minutes?| mins?| rs| rupees)?$/.test(
      s,
    )
  )
    return;
  if (cart.revision !== state.optionRevision || !state.optionConstraints)
    return {
      kind: "clarify",
      text: "Your cart changed. Which dishes should I check again?",
    };
  const previous = state.optionConstraints;
  const eta = Math.min(previous.eta ?? Infinity, f.max_eta_minutes ?? Infinity);
  const limit = Math.min(state.optionLimit, plan.limit ?? Infinity);
  if (!f.max_eta_minutes && !Number.isFinite(plan.limit)) return;
  const options = [];
  for (const d of offered) {
    const total =
      (d.requiresReplacement ? 0 : cart.total) +
      d.price * (state.optionQuantity ?? 1);
    if (d.eta_minutes > eta || total > limit) continue;
    // Preserve card order. Dropping a stale first choice could make a
    // subsequent "first" refer to a different dish.
    const current = await currentDish(call, d);
    if (!current || !fits(current, previous))
      return {
        kind: "clarify",
        text: "The menu changed. Which dish should I look up again?",
      };
    options.push(d);
  }
  if (!options.length)
    return {
      kind: "refuse",
      text: "None of those choices fit the new limit. Your cart is unchanged. Try a new search for a different dish.",
    };
  const constraints = {
    ...previous,
    limit,
    eta: Number.isFinite(eta) ? eta : undefined,
  };
  state.options = options;
  state.optionLimit = limit;
  state.optionConstraints = constraints;
  if (state.search) {
    state.search.limit = limit;
    if (constraints.eta) state.search.filters.max_eta_minutes = constraints.eta;
  }
  return {
    kind: "options",
    options,
    revision: cart.revision,
    text:
      options.length === 1
        ? "One of those dishes fits. Choose it to review your cart."
        : "These dishes fit the new limit. Which one would you like?",
  };
}
