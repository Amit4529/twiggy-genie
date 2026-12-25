import { quote } from "./quote.js";
import { quantityWords } from "./language.js";
import { meal } from "./context.js";
import { currentDish, fits } from "./model.js";

export function conversation(plan, p, name) {
  const { s } = plan;
  if (
    /^(?:what does (?:spicy|mild|spice level) mean|how (?:do|does) (?:you (?:measure|define|rate) (?:spice|spicy)|(?:the )?spice (?:scale|level) work)|(?:explain|what(?:'s| is| are)) (?:the |your )?spice (?:scale|levels?))$/.test(
      s,
    )
  )
    return {
      kind: "chat",
      text: "Each menu item has a spice level from 0 to 5. I use 0 for no spice, 0–2 for mild, 3 for medium, 4–5 for spicy and 5 for extra spicy. You can also ask for an exact level, such as “show food with spice level 3”.",
      prompts: [
        "Show mild food",
        "Show food with spice level 3",
        "Show spicy food",
      ],
    };
  if (
    /^(?:suggest food for now|what (?:(?:do you )?recommend|should i (?:eat|order|try)|can i (?:eat|order|get))|recommend something|suggest something)$/.test(
      s,
    )
  ) {
    plan.timeOfDay = meal().name;
    plan.browse = true;
    plan.specific = true;
    plan.unresolved = "";
    return;
  }
  if (
    /^(?:i(?: am|'m|m)? (?:really |very )?hungry|hungry|i want to eat something)$/.test(
      s,
    )
  )
    return {
      kind: "clarify",
      text: `I’ll check menus in ${p.city} within ₹${Math.min(p.budget, plan.limit ?? Infinity)}. What sounds good right now?`,
      prompts: ["Show spicy food", "Show quick food", "Suggest food for now"],
    };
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
  if (
    /^(help|commands|show commands|what can you do|how does this work|how can you help me)$/.test(
      s,
    )
  )
    return {
      kind: "chat",
      text: "Try /restaurants, /cart, /orders, /budget, /track or /review. You can also say “show spicy food”, “add first”, “make it two”, “swap paneer for something milder”, “remove one dosa” or “review cart”. You can also say “show my budget”, “set my order budget to ₹300”, “set my profile budget to ₹600”, “track my order” or “cancel my last order”. I’ll ask before checkout.",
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

// Selecting a replacement proposes a change. Only acceptSwitch can write it.
export function offerSwitch(pick, quantity, cart, state, constraints) {
  state.replacement = {
    dish: pick,
    quantity,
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
      text: `${quantity} × ${dish.name} would cost ₹${total}, above your ₹${constraints.limit} limit by ₹${total - constraints.limit}. Your cart is unchanged.`,
      prompts: total <= 1000000 ? ["Change my budget to ₹" + total] : [],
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
    guard: quote(c, dish, {
      min_spice: dish.spice_level,
      max_spice: dish.spice_level,
    }),
    dish_id: dish.id,
    quantity,
    revision,
  });
  return true;
}
