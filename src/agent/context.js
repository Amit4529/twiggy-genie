export function meal(now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
  if (hour < 11 && hour >= 5)
    return { name: "Breakfast", match: /idli|dosa|upma|paratha/i };
  if (hour < 16 && hour >= 11)
    return { name: "Lunch", match: /rice|biryani|thali|bowl|paneer/i };
  if (hour < 19 && hour >= 16)
    return {
      name: "Evening snacks",
      match: /chaat|puri|pav|vada|roll|brownie/i,
    };
  return { name: "Dinner", match: /biryani|masala|khichdi|dal|noodles|chole/i };
}
export function usual(orders) {
  const counts = new Map();
  for (const order of orders.filter((o) => o.status !== "CANCELLED")) {
    for (const item of order.items) {
      const entry = counts.get(item.id) ?? {
        item: { ...item, source: order.restaurant.name },
        count: 0,
      };
      entry.count++;
      counts.set(item.id, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.item;
}
