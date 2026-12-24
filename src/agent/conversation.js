import { quote } from "./quote.js";
import { quantityWords } from "./language.js";
import { meal } from "./context.js";
import { candidates } from "./match.js";
import { currentDish, fits } from "./model.js";

export function conversation(plan, p, name) {
  const { s } = plan;
  if (s === "suggest food for now") {
    plan.timeOfDay = meal().name;
    plan.browse = true;
    plan.specific = true;
    plan.unresolved = "";
    return;
  }
  if (
    plan.greeting ||
    /^(how are you|what's up|good morning|hi there|hello there|hey there)$/.test(
      s,
    )
  ) {
    const greeting = name ? "Hi " + name + "!" : "Hi! I’m Genie.";
    const period = meal().name.toLowerCase();
    const label = p.diet === "nonveg" ? "" : p.diet + " ";
    return {
      kind: "greeting",
      text:
        greeting +
        " What would you like from " +
        p.city +
        "? I can find " +
        label +
        "options for " +
        period +
        " within ₹" +
        p.budget +
        ".",
      prompts: [
        "Show quick " + label + "food",
        "What’s in my cart?",
        "My usual",
      ],
    };
  }
  if (/^(thanks|thank you|thank you so much|thanks a lot|dhanyavaad)$/.test(s))
    return {
      kind: "chat",
      text: "You’re welcome! I’m here if you need anything else.",
    };
  if (/^(help|what can you do|how does this work|how can you help me)$/.test(s))
    return {
      kind: "chat",
      text: "Tell me a dish or a budget. I can find food, change quantities and track your order. I’ll always show the total and ask before placing it.",
      prompts: ["Suggest something spicy", "Show my cart", "Track my order"],
    };
  if (
    /^(?:what(?:'s| is| are) |show |tell me |check )?(?:my )?(?:profile|preferences|allergies|allergens|diet|budget|address)$/.test(
      s,
    )
  ) {
    return {
      kind: "chat",
      text:
        "Your delivery address is " +
        p.address +
        ". Your diet is " +
        p.diet +
        " and your budget is ₹" +
        p.budget +
        ". " +
        (p.allergens.length
          ? "I’ll exclude " + p.allergens.join(", ") + "."
          : "You have no saved allergen exclusions."),
    };
  }
}

// A kitchen change is a decision about cart contents. It cannot submit an order.
export async function offerSwitch(plan, cart, call, state, constraints) {
  const [pick] = await candidates(plan, { total: 0, items: [] }, call);
  if (!pick || pick.restaurant_id === cart.restaurant.id) return;
  state.replacement = {
    dish: pick,
    quantity: plan.quantity,
    revision: cart.revision,
    constraints,
  };
  return describeSwitch(state.replacement, cart);
}
export function describeSwitch({ dish: pick, quantity, revision }, cart) {
  const total = quantity * pick.price;
  return {
    kind: "switch",
    revision,
    text:
      "I found " +
      quantity +
      " × " +
      pick.name +
      " at " +
      pick.source +
      " for ₹" +
      total +
      " (" +
      pick.eta_minutes +
      " min). Your ₹" +
      cart.total +
      " cart is from " +
      cart.restaurant.name +
      ". Replace its contents with " +
      pick.name +
      "? I’ll show you the new total before checkout.",
  };
}
// A pronoun during a proposed switch refers to the proposed dish. Even a
// valid new quantity still needs the user's permission to replace the cart.
export async function reviseSwitch(change, cart, call, s, state) {
  const { dish, revision, constraints } = change;
  const count = s.match(
    /^(?:make (?:it|that)|change (?:it|that) to|set (?:the )?quantity to) (\d+|[a-z]+)(?: portions?| plates?)?(?: please)?$/,
  )?.[1];
  const quantity = /^(?:ek aur|one more|add another)(?: one)?$/.test(s)
    ? change.quantity + 1
    : /^double(?: it| that)?$/.test(s)
      ? change.quantity * 2
      : count && Object.hasOwn(quantityWords, count)
        ? quantityWords[count]
        : Number(count);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)
    return {
      kind: "clarify",
      text: `I haven’t changed your cart. How many portions of ${dish.name} would you like? Please include the dish name.`,
    };
  const current = revision === cart.revision && (await currentDish(call, dish));
  if (!current || !fits(current, constraints))
    return {
      kind: "refuse",
      text: "The menu or cart changed. Please ask for the dish again.",
    };
  const total = quantity * current.price;
  if (total > constraints.limit)
    return {
      kind: "refuse",
      text: `${quantity} × ${dish.name} would cost ₹${total}, above your ₹${constraints.limit} limit. Your cart is unchanged.`,
    };
  state.replacement = { ...change, quantity };
  return describeSwitch(state.replacement, cart);
}
export async function acceptSwitch(change, cart, call) {
  const { dish, quantity, revision, constraints: c } = change;
  if (cart.revision !== revision) return false;
  const current = await currentDish(call, dish);
  if (!current || current.price * quantity > c.limit || !fits(current, c))
    return false;
  await call("edit_cart", {
    mode: "replace",
    guard: quote(c, dish),
    dish_id: dish.id,
    quantity,
    revision,
  });
  return true;
}
