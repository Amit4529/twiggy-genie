const setBudget =
  /^(?:(?:please )?(?:set|change|raise|increase|update|reduce|lower) (?:my |the )?(?:(saved|profile|default|order) )?budget (?:to )?|(?:my |new )?(?:(saved|profile|default|order) )?budget (?:is |of )?)(?:rs\.? )?(\d+)(?: rupees| rs)?(?: please)?$/;
function proposal(quote) {
  const command = "Confirm budget ₹" + quote.proposed_budget;
  return {
    kind: "budget",
    revision: quote.revision,
    text:
      quote.message + " To approve, say “" + command + "” within two minutes.",
    prompts: [command, "Keep current budget"],
  };
}
export function afterBudget(state, prior, limit, revision, message) {
  if (state.constraints) state.constraints.limit = limit;
  if (state.search) state.search.limit = limit;
  if (!prior || !["BUDGET", "NOT_LISTED"].includes(prior.guidance.code))
    return {
      kind: "chat",
      text: message + " What would you like to look for?",
    };
  const next =
    prior.guidance.code !== "NOT_LISTED"
      ? "Try again"
      : prior.search.filters.cuisine && !prior.search.filters.query
        ? "Show other cuisines"
        : "Show alternatives";
  const search = { ...prior.search, limit };
  state.recovery = {
    ...prior,
    search,
    revision,
    text: message,
    prompts: [next],
  };
  return {
    kind: "chat",
    text:
      message +
      " " +
      (next === "Show other cuisines"
        ? "The requested cuisine is still unavailable. Would you like to explore other cuisines within this limit?"
        : next === "Show alternatives"
          ? "The original item is still unavailable. Would you like to see other dishes?"
          : "Would you like to repeat the search?"),
    prompts: [next],
    revision,
  };
}
export async function budgetCommand(
  plan,
  p,
  state,
  call,
  reviewed,
  prior,
  text,
) {
  const s = plan.s;
  const held = state.budgetOffer;
  const confirmation = s.match(
    /^confirm (?:my )?budget (?:of )?(\d+)(?: rupees)?$/,
  );
  const change = s.match(setBudget);
  const amount = Number(change?.[3]);
  const question =
    text.includes("?") ||
    /\b(?:could|can|would|will) (?:you|u) (?:please )?confirm/i.test(text);
  const scope = change?.[1] ?? change?.[2];
  const read =
    /^(?:what(?:'s| is) |show |check )?(?:my )?(?:(?:order|saved|profile) )?budget$/.test(
      s,
    );
  if (held) {
    const quote = held.quote;
    if (
      /^(?:yes|confirm|ok|confirm budget|how much|why|what changes)$/.test(s) ||
      (confirmation &&
        (question ||
          !reviewed ||
          Number(confirmation[1]) !== quote.proposed_budget))
    ) {
      if (quote.expires_at > Date.now()) return proposal(quote);
    }
    delete state.budgetOffer;
    if (
      confirmation &&
      !question &&
      reviewed &&
      Number(confirmation[1]) === quote.proposed_budget
    ) {
      const result = await call("manage_budget", {
        mode: "confirm",
        approval_id: quote.approval_id,
        budget: quote.proposed_budget,
      });
      delete state.draft;
      const reply = afterBudget(
        state,
        held.prior,
        result.order_limit,
        result.revision,
        result.message,
      );
      return { ...reply, kind: "budget_updated", budget: result.saved_budget };
    }
    const cancelled = await call("manage_budget", {
      mode: "cancel",
      approval_id: quote.approval_id,
    });
    if (
      /^(?:keep (?:my |the |current )?budget|no|cancel|stop|never mind|yes|confirm|ok)$/.test(
        s,
      )
    )
      return { kind: "stop", text: cancelled.message };
  }
  if (!change && !read && !confirmation) return;
  if (change && question)
    return {
      kind: "clarify",
      text: "Your budget is unchanged. To request an update, say “set my order budget to” or “set my profile budget to” with the amount.",
    };
  // Changing settings retires old approvals and suggestions in this chat.
  for (const k of [
    "options",
    "pending",
    "receipt",
    "extra",
    "replacement",
    "quantityOffer",
  ])
    delete state[k];
  if (confirmation)
    return {
      kind: "clarify",
      text: "There is no matching active budget proposal. What budget would you like to set?",
    };
  if (read) {
    if (prior) state.recovery = prior;
    const result = await call("manage_budget", { mode: "view" });
    return {
      kind: "chat",
      text:
        result.message +
        " To change the saved limit, say “set my profile budget to” and an amount.",
    };
  }
  if (
    !Number.isSafeInteger(amount) ||
    amount < 1 ||
    amount > 1000000 ||
    plan.invalidNumber
  )
    return {
      kind: "clarify",
      text: "Choose a whole budget from ₹1 to ₹1,000,000. Your limits are unchanged.",
    };
  if (scope === "order" && amount > p.budget)
    return {
      kind: "clarify",
      text: `That exceeds your saved ₹${p.budget} budget. Do you want to review a change to your saved budget?`,
      prompts: ["Set my profile budget to ₹" + amount],
    };
  if ((scope === undefined || scope === "order") && amount <= p.budget) {
    plan.orderBudget = amount;
    return;
  }
  const quote = await call("manage_budget", {
    mode: "propose",
    budget: amount,
  });
  state.budgetOffer = { quote, prior };
  return proposal(quote);
}
