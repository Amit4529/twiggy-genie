const active = (o) => !["DELIVERED", "CANCELLED"].includes(o.status);
const clarify = () => ({
  kind: "clarify",
  text: "Which order should I use? Please give me its full order ID.",
});
const missing = () => ({
  kind: "refuse",
  text: "I couldn’t find an order for this account.",
});
// Route delivery questions to authenticated order reads, even if the
// language provider is offline or suggests a conversational filler.
export function trackingQuestion(s) {
  if (
    /^(?:track\b|status\b|order status\b|cancel (?:my |the )?(?:last )?order(?: #?[a-f0-9-]+)?$)/.test(
      s,
    )
  )
    return true;
  if (/\b(?:cancel|remove|delete|add|swap|place)\b/.test(s)) return false;
  return (
    (/\b(?:(?:my|our|the|this|last|latest|mera|meri) (?:order|delivery|food|meal)|order (?:#?[a-f0-9]{8}|status|update|eta|kab|kaha[n]?)|rider|driver|package)\b/.test(
      s,
    ) &&
      /\b(?:where(?:'s|s)?|status|eta|update[s]?|tracking|track|arriv\w*|due|when|how (?:much )?long(?:er)?|how far|delayed|late|preparing|prepared|ready|dispatched|delivered|on (?:its|the) way|kab|kaha[n]?)\b/.test(
        s,
      )) ||
    /^(?:(?:what(?:'s|s| is)|tell me|check|show me) )?(?:(?:the|my|current) )?(?:eta|delivery time|any updates?|how (?:much )?long(?:er)?|when will it arrive|is it on (?:its|the) way)(?: please)?$/.test(
      s,
    )
  );
}
function describe(order, label = "Order") {
  const stage = {
    PLACED:
      "Your order has been placed. The restaurant hasn’t accepted it yet.",
    ACCEPTED: "The restaurant has accepted your order. Preparation is next.",
    PREPARING: "The kitchen is preparing your food.",
    OUT_FOR_DELIVERY: "Your food is out for delivery.",
    DELIVERED: "Your order has been delivered.",
    CANCELLED: "This order was cancelled.",
  }[order.status];
  let eta = "";
  if (active(order) && order.eta_minutes && order.placed_at) {
    const due = order.placed_at + order.eta_minutes * 60000;
    const time = new Intl.DateTimeFormat("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    }).format(due);
    eta =
      due > Date.now()
        ? ` Estimated arrival around ${time} IST (${order.eta_minutes} min from placement).`
        : ` The original estimate of ${order.eta_minutes} min has passed. No updated arrival time is available.`;
  }
  return {
    kind: "status",
    order,
    text:
      label +
      " #" +
      order.order_id.slice(0, 8) +
      " from " +
      order.restaurant.name +
      " in " +
      order.restaurant.city +
      " · ₹" +
      order.total +
      ". " +
      stage +
      eta,
  };
}
export async function latestOrder(call, city, preferActive = false) {
  const { orders } = await call("list_orders", { current_city_only: true });
  const local = orders.filter((o) => o.restaurant.city === city);
  const open = local.filter(active);
  if (preferActive && open.length > 1) {
    const recent = open.slice(0, 3);
    return {
      kind: "clarify",
      text:
        "You have several active orders in " +
        city +
        ". Which should I track? " +
        recent
          .map(
            (o) => "#" + o.order_id.slice(0, 8) + " from " + o.restaurant.name,
          )
          .join(", ") +
        ".",
      prompts: recent.map((o) => "Track #" + o.order_id.slice(0, 8)),
    };
  }
  const current = (preferActive && open[0]) || local[0];
  if (!current)
    return {
      kind: "status",
      text: "No order has been placed in " + city + " on this account.",
    };
  const order = await call("track_order", { order_id: current.order_id });
  return describe(
    order,
    current === local[0] ? "Your latest order" : "Your order",
  );
}
export async function orderAction(s, text, city, call) {
  const cancel = s.startsWith("cancel");
  const ids = [
    ...s.matchAll(
      /(?:^|\s)#?([a-f0-9]{8}(?:-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})?)(?=\s|$)/g,
    ),
  ];
  if (ids.length > 1 || (cancel && text.includes("?"))) return clarify();
  const targetId = ids[0]?.[1];
  if (!targetId && /\d|#|order [a-f0-9-]{4,}$/.test(s)) return clarify();
  if (!targetId && !cancel)
    return latestOrder(call, city, !/\b(?:latest|last)\b/.test(s));
  if (targetId?.length === 36) {
    try {
      return describe(
        await call(cancel ? "cancel_order" : "track_order", {
          order_id: targetId,
        }),
      );
    } catch (error) {
      if (error.code === "ORDER") return missing();
      throw error;
    }
  }
  const { orders } = await call(
    "list_orders",
    targetId ? { order_prefix: targetId } : {},
  );
  const candidates = targetId
    ? orders.filter((o) => o.order_id.startsWith(targetId))
    : orders.filter(active);
  const last = /\blast order\b/.test(s);
  if (
    cancel &&
    !targetId &&
    !last &&
    (orders.length === 30 || (candidates.length && candidates[0] !== orders[0]))
  )
    return clarify();
  if (candidates.length > 1 && (targetId || (!last && cancel)))
    return clarify();
  const current = targetId
    ? candidates[0]
    : last
      ? orders[0]
      : (candidates[0] ?? orders[0]);
  if (!current) return missing();
  if (cancel && !targetId && current.restaurant.city !== city) return clarify();
  if (cancel && !active(current)) return describe(current);
  return describe(
    await call(cancel ? "cancel_order" : "track_order", {
      order_id: current.order_id,
    }),
  );
}
