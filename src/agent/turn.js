import {
  conversation,
  offerSwitch,
  acceptSwitch,
  reviseSwitch,
} from "./conversation.js";
import { budgetCommand, afterBudget } from "./budget.js";
import { blockedSearch, resumeSearch } from "./recovery.js";
import { relatedRequest, relatedOptions } from "./related.js";
import { orderAction, trackingQuestion } from "./orders.js";
import { mergeDraft } from "../limits.js";
import { quote } from "./quote.js";
import { parseRequest } from "./language.js";
import {
  choiceRequest,
  portionEdit,
  lineAnswer,
  filterCards,
} from "./references.js";
import {
  decision,
  detailRequest,
  reviewMessage,
  followUp,
} from "./checkout.js";
import { matchesDish, suggestSpelling } from "./dish.js";
import { candidates } from "./match.js";
import {
  cartConflict,
  noMatch,
  spiceQuestion,
  whyReplace,
  replacementReason,
  replacements,
  showOptions,
} from "./recommendations.js";
import { usual } from "./context.js";
import { suitable } from "../policy.js";
import {
  explain,
  guide,
  rememberSearch,
  currentDish,
  fits,
  stricter,
} from "./model.js";
const reply = (kind, text, more = {}) => ({ kind, text, ...more });
const ask = (text) => reply("clarify", text);
const refuse = (text) => reply("refuse", text);
const line = (i) => i.quantity + " × " + i.name;
export async function turn(
  text,
  p,
  state,
  call,
  name,
  vocab,
  infer,
  reviewed = true,
  updateDraft,
) {
  const plan = parseRequest(text, p, vocab);
  const { s, filters } = plan;
  const waiting = state.awaitingLine;
  delete state.awaitingLine;
  const choice = choiceRequest(s);
  const answer = waiting && lineAnswer(s, filters.query);
  const change = answer ? waiting : portionEdit(s);
  // Normalization strips the rupee sign. "Add ₹2" is neither a choice
  // of the second card nor permission to set a two-rupee order limit.
  const ambiguousAmount = (choice || change) && text.includes("₹");
  const prior = state.recovery;
  delete state.recovery;
  const budgetReply = await budgetCommand(
    plan,
    p,
    state,
    call,
    reviewed,
    prior,
    text,
  );
  if (budgetReply) return budgetReply;
  // Keep questions about an item's diet separate from a personal restriction.
  const disclosure =
    /\b(?:i am|i'm|im|we are|i eat|only eat|strictly|i follow) (?:a |strictly )?(?:veg|vegetarian|jain|eggetarian)\b|\b(?:veg|vegetarian|jain|eggetarian) only\b|\bno meat\b/.test(
      s,
    );
  const input = {
    avoid: filters.exclude_allergens.filter((a) => !p.allergens.includes(a)),
    diet: disclosure ? filters.diet : undefined,
    limit:
      plan.orderBudget ??
      (Number.isSafeInteger(plan.limit) &&
      plan.limit > 0 &&
      !plan.invalidNumber &&
      (/\bbudget\b/.test(s) ||
        (!plan.browse &&
          !(prior && /^try /.test(s)) &&
          !plan.invalidSpice &&
          !plan.unresolved &&
          !plan.unknownRestaurant &&
          !filters.query))
        ? plan.limit
        : undefined),
    revise:
      !!plan.orderBudget ||
      /\b(?:change|raise|increase|set|update|reduce) (?:my |the )?budget (?:to |is )?|\b(?:new|my) budget (?:is |of )?/.test(
        s,
      ),
  };
  if (ambiguousAmount) delete input.limit;
  const previous = state.draft ?? { avoid: [] };
  state.draft = updateDraft
    ? await updateDraft(input)
    : mergeDraft(previous, input);
  filters.exclude_allergens = [
    ...new Set([...filters.exclude_allergens, ...state.draft.avoid]),
  ];
  if (state.draft.diet) filters.diet = stricter(filters.diet, state.draft.diet);
  if (state.draft.limit) {
    if (input.revise && input.limit && state.constraints)
      state.constraints.limit = input.limit;
    plan.limit = Math.min(plan.limit ?? Infinity, state.draft.limit);
  }
  if (plan.orderBudget) {
    const limit = state.draft.limit;
    return afterBudget(
      state,
      prior,
      limit,
      prior?.revision,
      `This order’s limit is now ₹${limit}. Your saved budget remains ₹${p.budget}.`,
    );
  }
  if (prior && /^(?:why|why not|why is that|what happened)$/.test(s)) {
    if ((await call("view_cart")).revision !== prior.revision)
      return ask("Your cart changed. Which dish should I check now?");
    state.recovery = prior;
    return reply("clarify", prior.text, { prompts: prior.prompts });
  }
  const stopped = resumeSearch(plan, prior, p, vocab, state.draft);
  if (stopped) {
    state.recovery = prior;
    return stopped;
  }
  if (plan.resumed && state.draft.diet)
    filters.diet = stricter(filters.diet, state.draft.diet);
  let action = plan.resumed ? undefined : decision(text, s);
  if (action === "confirm" && state.pending && !reviewed) action = "review";
  if (
    !reviewed &&
    state.replacement &&
    ["replace", "review", "assent", "confirm"].includes(action)
  )
    action = "uncertain";
  if (
    action === "confirm" &&
    !state.pending &&
    !state.replacement &&
    /\b(?:place|order)\b/.test(s)
  )
    action = "review";
  const {
    pending,
    receipt,
    extra,
    quantityOffer,
    replacement,
    options: offered,
  } = state;
  // A decision belongs to exactly one displayed question. Status checks may
  // repeat the question if its cart and receipt are still current.
  for (const field of [
    "pending",
    "receipt",
    "extra",
    "quantityOffer",
    "options",
    "replacement",
  ])
    delete state[field];
  const cartQuestion =
    /^(?:what(?:'s| is) (?:in )?(?:my |the )?cart|cart total|how much is (?:in )?(?:the |my )?cart)$/.test(
      s,
    );
  const reason = replacement && whyReplace.test(s);
  const detail =
    (pending || replacement) &&
    (cartQuestion || detailRequest(s) || spiceQuestion.test(s) || reason);
  if (
    action === "status" ||
    detail ||
    (pending && ["review", "assent", "uncertain"].includes(action)) ||
    (replacement && action === "uncertain")
  )
    return followUp(
      call,
      state,
      p,
      { pending, receipt, extra, replacement },
      reason ? "why" : detail ? (cartQuestion ? "cart" : "details") : action,
    );
  if (action === "conditional")
    return ask(
      "I haven’t changed the cart or placed an order. What dish and updated requirements should I check?",
    );
  if (action === "stop")
    return reply("stop", "No order placed. Your cart is unchanged.");
  if (action === "uncertain")
    return reply(
      "clarify",
      "I haven’t changed anything. Would you like to review your cart?",
      { prompts: ["Review cart"] },
    );
  const switching =
    replacement && ["replace", "review", "assent", "confirm"].includes(action);
  if (action === "replace" && !switching)
    return ask("Which dish should replace your cart?");
  if (
    (disclosure || input.avoid.length) &&
    !plan.unresolved &&
    !filters.query &&
    !filters.cuisine &&
    !plan.named &&
    !/\b(?:order|show|suggest|find|add|swap|replace|recommend|food|meal|something|anything|search)\b/.test(
      s,
    )
  ) {
    const current = await call("view_cart");
    const conflict = current.items.some(
      (i) =>
        i.allergens.some((a) => filters.exclude_allergens.includes(a)) ||
        (filters.diet && !suitable(i, filters.diet)),
    );
    return ask(
      conflict
        ? "Your cart conflicts with that restriction. Please remove the conflicting dish. What would you like instead?"
        : "I’ll apply that restriction to this order. What would you like to eat?",
    );
  }
  if (
    input.limit &&
    /\bbudget\b/.test(s) &&
    !plan.named &&
    !filters.query &&
    !/\b(?:order|show|suggest|find|add|recommend|food|meal|something|anything|search)\b/.test(
      s,
    )
  )
    return ask(
      "I’ll keep this order within ₹" +
        Math.min(plan.limit, p.budget) +
        ". What would you like?",
    );
  if (offered?.length && spiceQuestion.test(s)) {
    const cart = await call("view_cart");
    return explain(offered, {}, state, cart, call);
  }
  if (
    /^(?:(?:list|show|view|check|see)(?: me)? )?(?:my |the )?(?:recent |past |previous )?(?:orders|order history)$/.test(
      s,
    )
  ) {
    const { orders } = await call("list_orders", { current_city_only: true });
    if (!orders.length)
      return reply("status", "You have no orders in " + p.city + ".", {
        prompts: ["Show restaurants"],
      });
    const recent = orders.slice(0, 5);
    return reply(
      "status",
      "Your latest orders in " +
        p.city +
        "\n" +
        recent
          .map(
            (o) =>
              "#" +
              o.order_id.slice(0, 8) +
              " · " +
              o.restaurant.name +
              " · ₹" +
              o.total +
              " · " +
              o.status.toLowerCase().replaceAll("_", " "),
          )
          .join("\n"),
      {
        prompts: recent
          .slice(0, 3)
          .map((o) => "Track #" + o.order_id.slice(0, 8)),
      },
    );
  }
  if (
    /^(?:(?:show|list|find)(?: me)? )?(?:the |open |nearby )*restaurants(?: near me)?$/.test(
      s,
    )
  ) {
    const result = await call("search_restaurants", filters);
    const picks = result.restaurants
      .filter((r) => r.is_open)
      .sort((a, b) => a.distance_km - b.distance_km)
      .slice(0, 3);
    if (!picks.length)
      return refuse(
        result.guidance?.message ??
          "I found no open restaurants for your profile.",
      );
    return reply(
      "chat",
      "Nearby restaurants in " +
        p.city +
        "\n" +
        picks
          .map(
            (r) =>
              r.name +
              " · " +
              r.cuisine +
              " · from ₹" +
              r.min_price +
              " · " +
              r.eta_minutes +
              " min",
          )
          .join("\n"),
      { prompts: picks.map((r) => "Show menu at " + r.name) },
    );
  }
  if (s.startsWith("/"))
    return ask(
      "I don’t recognize that command. Type /help for ordering, cart, budget and tracking commands.",
    );
  const smallTalk = conversation(plan, p, name);
  if (smallTalk) return smallTalk;
  if (plan.invalidSpice)
    return ask(
      "The menu uses spice levels from 0 to 5. Which single level would you like?",
    );
  if (!offered?.length && action === "confirm" && !switching) {
    if (!pending || !receipt)
      return reply(
        "clarify",
        "Please review the cart first. Shall I show you the total?",
        { prompts: ["Review cart"] },
      );
    const result = await call("place_order", { confirmation_id: pending });
    if (result.requires_second_confirmation) {
      state.pending = result.confirmation_id;
      state.receipt = receipt;
      state.extra = true;
      return reviewMessage(receipt, true);
    }
    delete state.draft;
    state.constraints = null;
    delete state.search;
    return reply(
      "ordered",
      "Placed your order for ₹" +
        result.total +
        " at " +
        result.restaurant.name +
        " (#" +
        result.order_id.slice(0, 8) +
        "). Estimated delivery in " +
        result.eta_minutes +
        " min. I’ll post updates here.",
      { order: result },
    );
  }
  if (trackingQuestion(s)) return orderAction(s, text, p.city, call);
  const cart = await call("view_cart");
  if (
    (answer && waiting.revision !== cart.revision) ||
    (change && receipt && receipt.revision !== cart.revision)
  )
    return ask(
      "Your cart changed. Which dish and quantity should I check now?",
    );
  if (
    (choice || change) &&
    (ambiguousAmount ||
      /[?？]/.test(text) ||
      /\b(?:could|would|can|will) (?:you|u)\b/i.test(text))
  ) {
    if (offered?.length) state.options = offered;
    return ask(
      "I’ve left the cart unchanged. Which dish and quantity should I use?",
    );
  }
  if (change || choice?.quantity !== undefined) {
    plan.quantity = change?.quantity ?? choice.quantity;
    plan.explicitQuantity = true;
    if (
      !Number.isSafeInteger(plan.quantity) ||
      plan.quantity < 1 ||
      plan.quantity > 99
    )
      return ask("How many portions would you like, from 1 to 99?");
  }
  if (plan.resumed && cart.revision !== prior.revision)
    return ask("Your cart changed. Which dish should I check again?");
  if (cart.unavailable?.length && !/^(clear|empty) (my |the )?cart$/.test(s))
    return refuse(
      "Some dishes are no longer available. Open your cart and remove those items before ordering.",
    );
  if (
    (replacement || offered?.length) &&
    (change ||
      /^(?:make (?:it|that)|change (?:it|that) to|set (?:the )?quantity to|ek aur|one more|add another|double|remove it|delete it)\b/.test(
        s,
      ))
  ) {
    if (/^(?:remove|delete)/.test(s))
      return ask("Which dish in your current cart should I remove?");
    if (replacement) return reviseSwitch(replacement, cart, call, s, state);
    return ask(
      "Which dish and how many portions would you like? I haven’t changed the cart.",
    );
  }
  const wantsReview =
    !switching &&
    (action === "review" ||
      action === "assent" ||
      (action === "confirm" && offered?.length));
  if (offered?.[0]?.requiresReplacement && whyReplace.test(s)) {
    const details = await explain(offered, {}, state, cart, call);
    if (details.options)
      details.text =
        replacementReason(cart, state.optionLimit, state.optionConstraints) +
        " " +
        details.text;
    return details;
  }
  if (wantsReview && quantityOffer) {
    if (quantityOffer.revision !== cart.revision)
      return ask("Your cart changed. How many portions do you want now?");
    state.quantityOffer = quantityOffer;
    return reply("clarify", "Please choose the quantity change first.", {
      prompts: ["Make it " + quantityOffer.count, "No"],
    });
  }
  if (
    wantsReview &&
    offered?.length &&
    (offered.length > 1 || action === "assent" || action === "confirm")
  ) {
    if (state.optionRevision !== cart.revision)
      return ask("The cart changed. Which dish should I look up again?");
    state.options = offered;
    return reply(
      action === "confirm" ? "clarify" : "options",
      offered[0].requiresReplacement
        ? "Which dish should replace the current cart? Choose one to review the change first."
        : "Which dish should I add? Choose one to see the total.",
      { options: offered, revision: cart.revision },
    );
  }
  const singleChoice = wantsReview && offered?.length === 1;
  if (cartQuestion) {
    return reply(
      "cart",
      cart.items.length
        ? "Your cart has " +
            cart.items.map(line).join(", ") +
            " from " +
            cart.restaurant.name +
            " for ₹" +
            cart.total +
            "."
        : "Your cart is empty. What would you like to add?",
      {
        prompts: cart.items.length
          ? ["Review cart", "Make it two"]
          : ["Show quick food"],
      },
    );
  }
  if (/\b(?:remove|delete)\b/.test(s) && !/^(?:remove|delete)\b/.test(s))
    return ask("Which cart item should I remove, and how many portions?");
  // A user may pick a named replacement instead of tapping its card. Bind only
  // a complete, unqualified match to the displayed quote, never a partial name.
  const namedChoice =
    offered?.length && !action && !text.includes("?")
      ? offered.findIndex(
          (d) =>
            d.name.toLowerCase() ===
            s
              .replace(
                /^(?:order|add|choose|pick|i'll take|go with) (?:the )?/,
                "",
              )
              .replace(/ please$/, ""),
        )
      : -1;
  if (!switching && !wantsReview && namedChoice < 0) {
    if (
      plan.invalidNumber ||
      !Number.isSafeInteger(plan.quantity) ||
      plan.quantity < 1 ||
      plan.quantity > 99
    )
      return ask(
        "Could you give me a whole number of portions from 1 to 99, with a positive budget?",
      );
    if (
      plan.limit !== undefined &&
      (plan.limit <= 0 || !Number.isSafeInteger(plan.limit))
    )
      return refuse(
        "I can’t find food within that budget. Your cart is unchanged.",
      );
    if (
      filters.max_eta_minutes !== undefined &&
      (filters.max_eta_minutes < 1 ||
        !Number.isSafeInteger(filters.max_eta_minutes))
    )
      return ask("How many minutes do you have for delivery?");
    if (filters.min_rating > 5)
      return refuse("The highest possible rating is 5. Nothing added.");
    if (
      /\b(vegan|kosher|halal|sesame|mustard|celery|lupin|sulphites?)\b/.test(s)
    )
      return refuse(
        "This menu does not have enough information to verify that restriction. I left your cart unchanged.",
      );
    if (
      /\b(?:do not|don't|dont|never|mat)\s+(?:order|add|buy|place|remove|cancel)\b/.test(
        s,
      ) ||
      plan.negatedDish
    )
      return ask("I’ll leave your cart as it is. What would you like instead?");
    const filtered = await filterCards(plan, offered, state, cart, call);
    if (filtered) return filtered;
    const clarification =
      !choice && !change && relatedRequest(plan, state.search, p, vocab);
    if (clarification) return ask(clarification);
    const guided =
      !choice &&
      !change &&
      !plan.related &&
      (await guide({
        plan,
        text,
        cart,
        state,
        offered,
        infer,
        call,
        budget: p.budget,
        city: p.city,
      }));
    if (guided) return guided;
  }
  const remembered = switching
    ? replacement.constraints
    : cart.items.length
      ? state.constraints
      : null;
  const limit = Math.min(
    p.budget,
    plan.limit ?? Infinity,
    remembered?.limit ?? Infinity,
  );
  plan.limit = limit;
  if (remembered) {
    filters.exclude_allergens = [
      ...new Set([...filters.exclude_allergens, ...remembered.avoid]),
    ];
    if (remembered.diet) filters.diet = stricter(filters.diet, remembered.diet);
    if (remembered.eta)
      filters.max_eta_minutes = Math.min(
        filters.max_eta_minutes ?? Infinity,
        remembered.eta,
      );
  }
  const constraints = {
    limit,
    avoid: filters.exclude_allergens,
    diet: filters.diet,
    eta: filters.max_eta_minutes,
  };
  async function preview() {
    const latest = await call("view_cart");
    const conflict = cartConflict(latest, constraints);
    if (conflict)
      return refuse(
        conflict + " Please remove or replace that item before checkout.",
      );
    if (latest.total > plan.limit)
      return refuse(
        `Your ₹${latest.total} cart is above the ₹${plan.limit} limit. Reduce the quantity or change your budget before checkout.`,
      );
    const data = await call("preview_order", {
      revision: latest.revision,
      guard: quote({ ...constraints, limit: plan.limit }),
    });
    if (data.revision !== latest.revision)
      return refuse("The cart just changed. Please review it again.");
    state.constraints = { ...constraints, limit: plan.limit };
    const { confirmation_id, ...receipt } = data;
    state.pending = confirmation_id;
    state.receipt = receipt;
    return reviewMessage(receipt);
  }
  if (switching) {
    if (!(await acceptSwitch(replacement, cart, call)))
      return refuse(
        "The cart or menu changed. I kept your current cart. Please ask for the dish again.",
      );
    return preview();
  }
  if (
    (wantsReview && !singleChoice) ||
    /^(show |view |review |preview |check |open |my )?(my )?(cart|order preview|checkout|check out|preview order|review order)$/.test(
      s,
    )
  ) {
    if (!cart.items.length)
      return ask("Your cart is empty. What would you like to eat?");
    return preview();
  }
  if (/^(clear|empty) (my |the )?cart$/.test(s)) {
    await call("edit_cart", { mode: "clear", revision: cart.revision });
    delete state.draft;
    state.constraints = null;
    delete state.search;
    return reply("clear", "Your cart is empty.");
  }
  const milder =
    /\b(?:less spicy|milder|kam spicy)\b/.test(s) ||
    (/\b(?:make (?:it|that)|change (?:it|that) to|swap|replace|switch)\b/.test(
      s,
    ) &&
      filters.max_spice !== undefined);
  const swap =
    !plan.question &&
    !plan.guided &&
    (milder || /\b(swap|replace|switch|instead)\b/.test(s)) &&
    cart.items.length > 0;
  const source =
    swap &&
    s.match(/^(?:swap|replace|switch)(?: out)? (.+?) (?:for|with|to)\b/)?.[1];
  const explicitSource =
    source &&
    !/^(?:(?:this|that|the) (?:one|dish|item)|it|that|this)$/.test(source);
  const parsed = explicitSource ? parseRequest(source, p, vocab) : null;
  if (parsed && (!parsed.filters.query || parsed.unresolved))
    return ask("Which dish in your cart should I replace?");
  const targetQuery = swap ? parsed?.filters.query : filters.query;
  const target = targetQuery
    ? cart.items.filter((d) => matchesDish(d.name, targetQuery))
    : cart.items;
  const item = target.length === 1 ? target[0] : null;
  const edit =
    !plan.guided &&
    (change ||
      /^(make (it|that)|change (it|that) to|ek aur|one more|remove|delete|double|add another)/.test(
        s,
      ));
  if (
    edit &&
    !swap &&
    /^(remove|delete)/.test(s) &&
    filters.query &&
    !target.length
  )
    return ask("Which item in your cart should I remove?");
  if ((swap || edit) && !item) {
    if (change && cart.items.length > 1) {
      state.awaitingLine = { ...change, revision: cart.revision };
      return ask(
        "Which dish should I change? Your cart has " +
          cart.items.map(line).join(", ") +
          ".",
      );
    }
    return ask(
      cart.items.length
        ? "Which dish in your cart should I change?"
        : "Which dish would you like me to add?",
    );
  }
  if ((edit || swap) && !change && plan.unresolved)
    return ask(
      "Which menu dish did you mean by “" +
        plan.unresolved +
        "”? I left your cart unchanged.",
    );
  if (edit && !swap) {
    if (filters.query && !matchesDish(item.name, filters.query))
      return ask("That dish isn’t in your cart. Which item should I change?");
    if (
      quantityOffer &&
      s === "make it " + quantityOffer.count &&
      (quantityOffer.id !== item.id ||
        quantityOffer.price !== item.price ||
        quantityOffer.revision !== cart.revision)
    )
      return refuse(
        "The cart changed. Review it again before changing the quantity.",
      );
    const reducing =
      change?.mode === "remove" || /^(?:remove|delete)\b/.test(s);
    if (reducing && plan.explicitQuantity && plan.quantity > item.quantity)
      return ask(
        "There are only " +
          item.quantity +
          " portions. How many should I remove?",
      );
    const remove =
      reducing && (!plan.explicitQuantity || plan.quantity === item.quantity);
    if (reducing) {
      const updated = await call("edit_cart", {
        mode: "remove",
        dish_id: item.id,
        ...(remove ? {} : { quantity: plan.quantity }),
        revision: cart.revision,
      });
      if (!updated.items.length) {
        state.constraints = null;
        delete state.search;
        return reply("clear", "Removed the last item.");
      }
      return preview();
    }
    if (/^(?:make|change)\b/.test(s) && !plan.explicitQuantity)
      return ask("How many portions would you like?");
    const quantity =
      change?.mode === "increase"
        ? item.quantity + change.quantity
        : /ek aur|another|one more/.test(s)
          ? item.quantity + 1
          : s.startsWith("double")
            ? 2 * item.quantity
            : plan.quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)
      return ask("How many portions would you like, from 1 to 99?");
    if (
      cart.items.some(
        (i) =>
          i.allergens.some((a) => filters.exclude_allergens.includes(a)) ||
          (filters.diet && !suitable(i, filters.diet)) ||
          i.eta_minutes > filters.max_eta_minutes,
      )
    )
      return refuse(
        "Your cart doesn’t match these restrictions. Please review the items first.",
      );
    const updatedTotal = cart.total + (quantity - item.quantity) * item.price;
    if (updatedTotal > limit)
      return reply(
        "refuse",
        `That change would cost ₹${updatedTotal}, which is ₹${updatedTotal - limit} above your ₹${limit} limit. I kept the current quantity. You can change the budget and ask again.`,
        {
          prompts:
            updatedTotal <= 1000000
              ? ["Change my budget to ₹" + updatedTotal, "Review cart"]
              : ["Review cart"],
        },
      );
    await call("edit_cart", {
      mode: "set",
      guard: quote(constraints, item),
      dish_id: item.id,
      quantity,
      revision: cart.revision,
    });
    return preview();
  }
  if (swap) {
    const next = s.split(/\b(?:for|with|to)\b/).pop();
    const replacement = parseRequest(next, p, vocab);
    if (replacement.filters.query && next !== s)
      filters.query = replacement.filters.query;
    else if (next !== s || !/instead/.test(s)) delete filters.query;
    if (!filters.query && !filters.cuisine && !plan.named && !milder)
      return ask("Which dish should I use as the replacement?");
    plan.quantity = item.quantity;
    if (milder) {
      if (
        !filters.query &&
        !/\b(?:something|anything|instead|different)\b/.test(s)
      ) {
        const original = state.search?.filters.query;
        filters.query =
          original && matchesDish(item.name, original)
            ? original
            : item.name
                .toLowerCase()
                .replace(/\s*\([^)]*\)/g, "")
                .trim();
        plan.named = cart.restaurant;
      }
      if (item.spice_level === 0)
        return ask(
          "This dish is already at spice level zero. Would you like a different dish?",
        );
      filters.max_spice = Math.min(
        filters.max_spice ?? 5,
        item.spice_level - 1,
      );
    }
  }
  if (
    !Number.isInteger(plan.quantity) ||
    plan.quantity < 1 ||
    plan.quantity > 99
  )
    return ask("How many portions would you like, from 1 to 99?");
  if (plan.unknownRestaurant) {
    if (plan.unknownRestaurant.length > 100)
      return ask("What is the restaurant name?");
    rememberSearch(plan, state, cart);
    const { guidance } = await call("search_restaurants", {
      ...filters,
      restaurant_name: plan.unknownRestaurant,
      portions: plan.quantity,
      max_total: limit,
      dish_only: true,
    });
    if (guidance) return blockedSearch(state, plan, p, cart, guidance);
    return ask("Which restaurant did you mean?");
  }
  if (plan.named?.city && plan.named.city !== p.city)
    return refuse(
      `${plan.named.name} is in ${plan.named.city}. Your delivery city is ${p.city}. I can only order from restaurants in your delivery city. Your cart is unchanged.`,
    );
  if (plan.named && !plan.named.is_open)
    return refuse(
      `${plan.named.name} is closed right now. Your cart is unchanged. Try another restaurant in ${p.city}.`,
    );
  if (plan.related)
    return relatedOptions(plan, state, cart, constraints, call, p);
  if (/\b(usual|again from last|repeat my|reorder)\b/.test(s)) {
    const past = usual(
      (await call("list_orders", { current_city_only: true })).orders.filter(
        (order) => order.restaurant.city === p.city,
      ),
    );
    if (!past)
      return ask(
        "I don’t have a previous order in this city. What sounds good?",
      );
    // History identifies a dish. Only the current menu can quote it.
    const { restaurant, dishes } = await call("get_menu", {
      restaurant_id: past.restaurant_id,
    });
    const live = dishes.find((d) => d.id === past.id && d.name === past.name);
    if (
      !live ||
      !restaurant.is_open ||
      (cart.restaurant && restaurant.id !== cart.restaurant.id) ||
      (plan.named && plan.named.id !== restaurant.id) ||
      !fits(live, constraints) ||
      !suitable(live, p.diet) ||
      !matchesDish(live.name, filters.query) ||
      (filters.veg_type && live.veg_type !== filters.veg_type) ||
      live.spice_level < filters.min_spice ||
      live.spice_level > filters.max_spice ||
      restaurant.rating < filters.min_rating ||
      (filters.cuisine &&
        !restaurant.cuisine
          .toLowerCase()
          .includes(filters.cuisine.toLowerCase())) ||
      live.price * plan.quantity + cart.total > limit ||
      (cart.items.find((d) => d.id === live.id)?.quantity ?? 0) +
        plan.quantity >
        99
    )
      return refuse(
        "Your usual doesn’t fit the current menu, cart or preferences. Would you like different suggestions?",
      );
    const item = { ...live, source: restaurant.name };
    state.optionRevision = cart.revision;
    state.options = [item];
    state.optionLimit = limit;
    state.optionQuantity = plan.quantity;
    state.optionConstraints = constraints;
    return reply(
      "options",
      "Your usual is " +
        plan.quantity +
        " × " +
        item.name +
        " for ₹" +
        item.price * plan.quantity +
        " (" +
        item.eta_minutes +
        " min)" +
        ". Say “add first” to put it in your cart.",
      { options: [item] },
    );
  }
  const selected = singleChoice
    ? 1
    : namedChoice >= 0
      ? namedChoice + 1
      : choice?.position;
  let picked;
  if (selected && !offered) return ask("Which dish would you like to add?");
  if (selected && offered) {
    if (state.optionRevision !== cart.revision)
      return ask("Your cart changed. What should I look up again?");
    if (
      namedChoice >= 0 &&
      offered.filter((d) => d.name === offered[namedChoice].name).length > 1
    ) {
      state.options = offered;
      return reply(
        "clarify",
        "That dish appears more than once. Which restaurant should I use? Select a card to review it.",
        { options: offered, revision: cart.revision },
      );
    }
    picked = offered[selected - 1];
    if (!picked) return ask("Which of the listed dishes would you like?");
    if (state.optionConstraints) {
      const c = state.optionConstraints;
      filters.exclude_allergens = [
        ...new Set([...c.avoid, ...filters.exclude_allergens]),
      ];
      if (c.diet) filters.diet = stricter(filters.diet, c.diet);
      if (c.eta)
        filters.max_eta_minutes = Math.min(
          filters.max_eta_minutes ?? Infinity,
          c.eta,
        );
      Object.assign(constraints, {
        avoid: filters.exclude_allergens,
        diet: filters.diet,
        eta: filters.max_eta_minutes,
      });
    }
    plan.quantity = choice?.quantity ?? state.optionQuantity ?? 1;
    plan.limit = Math.min(plan.limit, state.optionLimit ?? Infinity);
    constraints.limit = plan.limit;
  } else {
    if ((!plan.specific || plan.unresolved) && !swap) {
      const nearby = suggestSpelling(plan.unresolved ?? "", vocab?.words);
      if (!nearby)
        return ask(
          plan.unresolved
            ? "I couldn’t match “" +
                plan.unresolved +
                "” to a menu item. Which dish did you mean? Your cart is unchanged."
            : "What kind of food are you craving, or what budget should I use?",
        );
      filters.query = [filters.query, nearby].filter(Boolean).join(" ");
      plan.browse = true;
    }
    rememberSearch(plan, state, cart);
    const conflict = cart.items.some((d) => !fits(d, constraints));
    const choices =
      !swap && conflict
        ? []
        : await candidates(plan, cart, call, swap ? item : null);
    if (!choices.length && cart.items.length && !swap) {
      const proposal = await replacements(
        plan,
        cart,
        call,
        state,
        constraints,
        p.city,
      );
      if (proposal) return proposal;
    }
    if (!choices.length && filters.query?.includes("chow mein")) {
      // Hakka noodles are a related dish, not a spelling variant of chow mein.
      const related = {
        ...filters,
        query: filters.query.replace("chow mein", "noodles"),
      };
      const options =
        swap || conflict
          ? []
          : await candidates(
              { ...plan, filters: related, cheap: true },
              cart,
              call,
            );
      const price = plan.budgetLabel ? " " + plan.budgetLabel : "";
      const message =
        "I couldn’t find chow mein" +
        price +
        " in " +
        p.city +
        ". Your cart is unchanged.";
      if (!options.length) return refuse(message);
      return showOptions(
        state,
        plan,
        constraints,
        options,
        message +
          " Would you like one of these noodle dishes instead? Select a dish to add it.",
      );
    }
    if (
      !choices.length &&
      !swap &&
      plan.guidance &&
      plan.guidance.code !== "FILTERS" &&
      !(plan.named && plan.guidance.code === "NOT_LISTED")
    ) {
      return blockedSearch(state, plan, p, cart, plan.guidance);
    }
    if (!choices.length) return noMatch(plan, p, call, swap);
    const openChoice =
      /\b(something|anything|whatever|kuch|food|meal|lunch|dinner|breakfast|snacks?|dish)\b/.test(
        s,
      );
    if (
      (plan.browse ||
        (!filters.query && !filters.cuisine && !plan.named && !openChoice)) &&
      !swap
    ) {
      const result = showOptions(
        state,
        plan,
        constraints,
        choices,
        plan.unresolved
          ? "I found these possible matches. Choose a dish if one looks right. I haven’t changed your cart."
          : plan.timeOfDay
            ? "Here are my " +
              plan.timeOfDay.toLowerCase() +
              " picks for " +
              p.city +
              ". Choose a dish to review it."
            : plan.cheap
              ? "Here are the lowest prices I found. Choose a dish to review it."
              : plan.quick
                ? "These are the quickest matches I found. Choose one to review it."
                : "Here are my picks. Say “add first” or choose a dish.",
      );
      if (
        (plan.named && (plan.resumed || /\bmenu\b/.test(s))) ||
        (plan.question && !plan.guided && filters.query && !plan.unresolved)
      )
        return explain(state.options, {}, state, cart, call);
      return result;
    }
    picked = choices[0];
  }
  // A replacement is priced as its own order. Never fall through to add_to_cart.
  if (picked.requiresReplacement) {
    const current = await currentDish(call, picked);
    if (
      !current ||
      !cart.items.length ||
      current.price * plan.quantity > plan.limit ||
      !fits(current, constraints)
    )
      return refuse(
        "That replacement no longer matches your cart, menu or limits. Please search again.",
      );
    return offerSwitch(current, plan.quantity, cart, state, constraints);
  }
  if (
    cart.total -
      (swap ? item.price * item.quantity : 0) +
      picked.price * plan.quantity >
    plan.limit
  )
    return refuse("That exceeds your budget. Your cart is unchanged.");
  picked = await currentDish(call, picked);
  if (
    !picked ||
    filters.exclude_allergens.some((a) => picked.allergens.includes(a))
  )
    return refuse("The menu or your preferences changed. Please search again.");
  if (
    (filters.diet && !suitable(picked, filters.diet)) ||
    picked.eta_minutes > filters.max_eta_minutes
  )
    return refuse("That option no longer matches. Please search again.");
  if (
    cart.items.some(
      (i) =>
        i.id !== (swap ? item.id : null) &&
        (i.allergens.some((a) => filters.exclude_allergens.includes(a)) ||
          (filters.diet && !suitable(i, filters.diet)) ||
          i.eta_minutes > filters.max_eta_minutes),
    )
  )
    return refuse(
      "The existing cart conflicts with this request. Please review those items first.",
    );
  const args = {
    dish_id: picked.id,
    guard: quote({ ...constraints, limit: plan.limit }, picked, filters),
    quantity: plan.quantity,
    revision: cart.revision,
  };
  try {
    if (swap)
      await call("edit_cart", { ...args, mode: "swap", replace_id: item.id });
    else await call("add_to_cart", args);
  } catch (error) {
    if (error.code === "CHANGED") return refuse(error.message);
    throw error;
  }
  state.options = null;
  state.constraints = { ...constraints, limit: plan.limit };
  return preview();
}
