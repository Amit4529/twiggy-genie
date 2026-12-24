const active = (o) => !["DELIVERED", "CANCELLED"].includes(o.status);
const clarify = () => ({
  kind: "clarify",
  text: "Which order should I use? Please give me its full order ID.",
});
const missing = () => ({
  kind: "refuse",
  text: "I couldn’t find an order for this account.",
});
function describe(order) {
  return {
    kind: "status",
    order,
    text: `Order #${order.order_id.slice(0, 8)} from ${order.restaurant.name} in ${order.restaurant.city} is ${order.status.toLowerCase().replaceAll("_", " ")}.`,
  };
}
export async function latestOrder(call, city) {
  const { orders } = await call("list_orders", { current_city_only: true });
  const current = orders.find((o) => o.restaurant.city === city);
  const order =
    current && (await call("track_order", { order_id: current.order_id }));
  return {
    kind: "status",
    order,
    text: order
      ? `Your latest order in ${city} is #${order.order_id.slice(0, 8)} from ${order.restaurant.name} for ₹${order.total}. Its status is ${order.status.toLowerCase().replaceAll("_", " ")}.`
      : `No order has been placed in ${city} on this account.`,
  };
}
export async function orderAction(s, text, city, call) {
  const cancel = s.startsWith("cancel");
  const targetId = s.match(
    /(?:^|\s)#?([a-f0-9]{8}(?:-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})?)$/,
  )?.[1];
  if (cancel && text.includes("?")) return clarify();
  if (!targetId && /\d|#|order [a-f0-9-]+$/.test(s)) return clarify();
  if (!targetId && !cancel) return latestOrder(call, city);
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
