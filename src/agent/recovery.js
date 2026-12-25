// A failed search can be refined. No follow-up here authorizes a cart edit.
export function blockedSearch(state, plan, p, cart, g) {
  const prompts = [];
  const q = g.alternative ?? g;
  const correction = g.suggested_restaurant;
  if (correction) prompts.push("Show menu at " + correction.name);
  if (g.code === "NOT_LISTED" && q.minimum_total && q.shortfall === 0)
    prompts.push(
      plan.filters.cuisine && !plan.filters.query
        ? "Show other cuisines"
        : "Show alternatives",
    );
  if (q.shortfall && q.affordable_portions)
    prompts.push(
      (g.alternative ? "Show alternatives for " : "Try ") +
        q.affordable_portions +
        " portions",
    );
  if (q.shortfall && q.minimum_total <= 1000000)
    prompts.push(
      (g.alternative ? "Show alternatives up to ₹" : "Try up to ₹") +
        q.minimum_total,
    );
  if (g.minimum_eta) prompts.push("Try within " + g.minimum_eta + " minutes");
  const over = q.shortfall && q.minimum_total > p.budget;
  if (
    q.shortfall &&
    q.minimum_total <= 1000000 &&
    q.minimum_total > Math.min(p.budget, state.draft?.limit ?? Infinity)
  ) {
    prompts.pop();
    prompts.push("Change my budget to ₹" + q.minimum_total);
  }
  const note =
    g.alternative && q.shortfall && q.minimum_total > 2000
      ? " An order above ₹2,000 needs two confirmations."
      : "";
  const advice = over
    ? " Your saved budget is ₹" +
      p.budget +
      ". A higher profile limit needs your approval."
    : "";
  const narrow =
    g.code === "NOT_LISTED" &&
    g.alternative &&
    !q.shortfall &&
    plan.filters.query?.includes("chicken");
  if (narrow) prompts.unshift("Show chicken alternatives");
  const text = g.message + note + advice + " Your cart is unchanged.";
  state.recovery = {
    search: state.search,
    revision: cart.revision,
    guidance: g,
    text,
    prompts,
  };
  return {
    kind: correction ? "clarify" : "refuse",
    text,
    reason: g.code,
    guidance: g,
    prompts,
    revision: cart.revision,
  };
}

export function resumeSearch(plan, prior, p, vocab, active) {
  if (!prior) return;
  const { s } = plan;
  const { search, guidance: g } = prior;
  const correction = g.suggested_restaurant;
  const menu =
    correction &&
    (s === "show menu at " + correction.name.toLowerCase() ||
      /^(?:yes|yes please|show (?:me )?(?:its |the )?menu)$/.test(s));
  const settled =
    /^(?:yes|yes please|sure|ok)$/.test(s) && prior.prompts?.length === 1;
  const choice =
    settled &&
    ["Show alternatives", "Show other cuisines", "Try again"].includes(
      prior.prompts[0],
    )
      ? prior.prompts[0].toLowerCase()
      : s;
  const broaden = choice === "show other cuisines";
  const other = (broaden ? "show alternatives" : choice).match(
    /^(?:show (?:me )?|find |suggest )?(chicken )?(?:alternatives|other dishes|other options|something else)(?: for (\d{1,2}) portions?| up to (\d{1,7}))?$/,
  );
  const retry = choice.match(
    /^try (?:again|(?:up to (\d{1,7}))|(?:(\d{1,2}) portions?)|within (\d{1,4}) minutes?)$/,
  );
  if (!menu && !other && !retry) return;
  const f = { ...search.filters };
  if (other) {
    if (broaden) delete f.cuisine;
    delete f.query;
    if (other[1]) f.query = "chicken";
  }
  if (retry?.[3]) f.max_eta_minutes = Number(retry[3]);
  f.exclude_allergens = [
    ...new Set([...f.exclude_allergens, ...active.avoid, ...p.allergens]),
  ];
  const named = menu
    ? vocab.restaurants.find(
        (r) => r.id === correction.id && r.name === correction.name,
      )
    : search.named;
  if (menu && !named)
    return {
      kind: "clarify",
      text: "That listing changed. Which restaurant should I check?",
    };
  const target = Number(other?.[3] ?? retry?.[1] ?? search.limit);
  const cap = Math.min(p.budget, active.limit ?? Infinity);
  if (target > cap)
    return {
      kind: "clarify",
      text: `The current limit is ₹${cap}. To change it, say “change my budget to ₹${target}”. Your cart is unchanged.`,
      prompts: ["Change my budget to ₹" + target],
    };
  Object.assign(plan, {
    resumed: true,
    browse: true,
    specific: true,
    unresolved: "",
    unknownRestaurant: false,
    named,
    limit: target,
    quantity: Number(other?.[2] ?? retry?.[2] ?? search.quantity),
    cheap: !!other || search.sort === "cheap",
    quick: search.sort === "quick" && !other,
  });
  for (const key of Object.keys(plan.filters)) delete plan.filters[key];
  Object.assign(plan.filters, f);
}
