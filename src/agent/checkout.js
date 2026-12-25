import { latestOrder } from "./orders.js";
import { affirmative } from "./language.js";
import { describeSwitch } from "./conversation.js";
import { currentDish, fits } from "./model.js";

function askingAboutSubmission(words) {
  const q = words.replace(
    /^(?:so|well|and|just checking|tell me|check|check if|tell me if|check whether|tell me whether)(?: and)? /,
    "",
  );
  return [
    /^(?:did|have) (?:you|u|we|i|genie) (?:already |actually |just |successfully )?(?:order(?:ed)?|placed?|submit(?:ted)?|confirm(?:ed)?|book(?:ed)?|send|sent|put in|make|made|cancel(?:led)?)\b/,
    /^(?:is|was|has|have|are|were) (?:my |the |this |that |our |an |any |your )?(?:orders?|food|it|this|that|cart) (?:already |been |being |successfully )*(?:placed|ordered|confirmed|submitted|sent|booked|accepted|cancelled|canceled|done|gone through)\b/,
    /^(?:did|has) (?:my |the |our )?(?:order|it|that|this) (?:go|gone) through\b/,
    /^(?:my order |order |it )?(?:placed|ordered|confirmed|submitted)(?: yet)?$/,
    /^(?:mera )?order (?:ho gaya|hua|kar diya|kiya)\b/,
    /^(?:what(?:'s| is) (?:the )?status of (?:my |the )?order|(?:my )?order status|any (?:update|news) on my order|do you have my order)$/,
  ].some((re) => re.test(q));
}

// Only a complete decision can authorize a cart change. Questions, conditions
// and a new restriction must not be treated as a shorter "yes".
export function decision(text, s) {
  const words = s
    .replace(/^(yes|no|ok|okay|sure|haan|yep|yeah|alright) and /, "$1 ")
    .replace(/ and please$/, " please")
    .replace(/^please /, "")
    .replace(/ please$/, "");
  if (
    /^(?:no|nope|nahi|no thanks|no thank you|stop|never mind|nevermind|cancel|keep (?:my |the )?(?:current )?cart|not now|don't|do not|wait|hold on|i don't want it)$/.test(
      words,
    ) ||
    /\b(?:no|not|don't|dont|never|mat) (?:order|place|buy|confirm|switch|swap|replace|change|cancel|add|remove|clear|delete)\b/.test(
      words,
    )
  )
    return "stop";
  if (askingAboutSubmission(words)) return "status";
  const qualified =
    /^(?:yes|ok(?:ay)?|sure|go ahead|confirm|order it)\b.*\b(?:if|but|unless|except|provided|only|without|avoid|no|under|below|within)\b/.test(
      words,
    );
  if (qualified) return "conditional";
  const question =
    text.includes("?") || /\b(?:can|could|would|will) (?:u|you)\b/i.test(text);
  const rest = words.replace(
    /^(?:ok(?:ay)?|yes|yeah|yep|sure|alright|go ahead(?! with))(?: and)? (?:please )?/,
    "",
  );
  if (
    /^(?:replace (?:my |the )?cart|switch(?: restaurants?)?|replace it|switch to it)$/.test(
      rest,
    )
  )
    return question ? "uncertain" : "replace";
  const order =
    /^(?:order (?:it|that|this|the same|this one|that one)|add (?:it|that|this|this one|that one)(?: to (?:my |the )?cart)?|do (?:it|that)|go (?:ahead )?with (?:it|that)|order (?:kar do|kardo)|mangwa do)(?: for me)?(?: now)?$/.test(
      rest,
    );
  const confirm =
    affirmative(words) ||
    /^(?:(?:ok(?:ay)?|yes) )?(?:confirm (?:it|my order|the order)|place (?:this |the |my )?order|place it|go ahead)$/.test(
      words,
    );
  const assent =
    /^(?:ok(?:ay)?|sure|alright|yep|yeah|sounds good|let's do it|ok(?:ay)? sure)$/.test(
      words,
    );
  if (!(order || confirm || assent)) return;
  if (question) return "uncertain";
  if (assent) return "assent";
  if (confirm || /^yes order /.test(words)) return "confirm";
  return "review";
}

export function detailRequest(s) {
  return /^(?:how much(?: is (?:it|that|this)| does it cost)?|what(?:'s| is) (?:the |my )?(?:total|price|eta|delivery time|cost)|how long(?: will it take)?|when will it (?:arrive|get here)|which restaurant|is it (?:spicy|veg|vegetarian|jain)|how spicy is it|what (?:are the )?allergens|does it (?:have|contain) (?:peanuts?|nuts?|gluten|dairy|eggs?|soy|shellfish))$/.test(
    s,
  );
}

function details(items) {
  return items
    .map(
      (d) =>
        `${d.name} · ${d.veg_type}${d.jain_friendly ? " · Jain-friendly" : ""} · spice ${d.spice_level}/5 · ${d.allergens.length ? "lists " + d.allergens.join(", ").replaceAll("_", " ") : "no allergens listed"}. `,
    )
    .join("");
}

export function reviewMessage(preview, extra = false, prefix = "") {
  return {
    kind: extra ? "extra" : "preview",
    preview,
    text:
      prefix +
      (extra
        ? `This order is above ₹2,000. Confirm again to place it for ₹${preview.total}?`
        : `${preview.items.map((i) => i.quantity + " × " + i.name).join(", ")} from ${preview.restaurant.name} comes to ₹${preview.total}. Delivery to ${preview.address} in about ${preview.eta_minutes} min. Place this order?`),
  };
}

export async function followUp(call, state, p, prior, mode) {
  const status = mode === "status";
  const detailed = mode === "details";
  const { order, text: history } = status
    ? await latestOrder(call, p.city)
    : {};
  const cart = await call("view_cart");
  if (!cart.items.length)
    return status
      ? { kind: "status", text: history, order }
      : {
          kind: "clarify",
          text: "Your cart is now empty. What would you like to add?",
        };
  const prefix = status
    ? history + " Your current cart hasn’t been ordered. "
    : mode === "cart" && prior.replacement
      ? `Your cart still contains ${cart.items.map((d) => d.quantity + " × " + d.name).join(", ")}. `
      : "";
  const { replacement, receipt, pending, extra } = prior;
  if (replacement?.revision === cart.revision) {
    const dish = await currentDish(call, replacement.dish);
    if (dish && fits(dish, replacement.constraints)) {
      state.replacement = replacement;
      const offer = describeSwitch(replacement, cart);
      const why =
        mode !== "why"
          ? ""
          : dish.restaurant_id !== cart.restaurant.id
            ? "These dishes come from different restaurants. Each order can use only one restaurant. "
            : "Adding this to your current cart would exceed your budget or conflict with your restrictions. ";
      offer.text =
        prefix + why + (detailed ? details([dish]) : "") + offer.text;
      return offer;
    }
  }
  if (
    pending &&
    receipt &&
    receipt.expires_at > Date.now() &&
    receipt.revision === cart.revision &&
    receipt.total === cart.total &&
    receipt.eta_minutes === cart.eta_minutes &&
    JSON.stringify(receipt.items) === JSON.stringify(cart.items)
  ) {
    Object.assign(state, { pending, receipt, extra });
    return reviewMessage(
      receipt,
      extra,
      prefix + (detailed ? details(cart.items) : ""),
    );
  }
  const reason =
    prior.pending || prior.replacement
      ? "The previous offer expired or changed. "
      : "";
  return {
    kind: "status",
    text:
      prefix +
      reason +
      `Review the ₹${cart.total} cart from ${cart.restaurant.name} before confirming.`,
    prompts: ["Review cart"],
    order,
  };
}
