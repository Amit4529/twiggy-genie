import { check } from "./errors.js";
export const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
export function status(row, now = Date.now()) {
  if (row.cancelled) return "CANCELLED";
  const step = Number(process.env.STAGE_MS) || 15000;
  return stages[
    Math.max(0, Math.min(4, Math.floor((now - row.placed) / step)))
  ];
}
function present(row) {
  const state = status(row);
  return {
    order_id: row.id,
    status: state,
    placed_at: row.placed,
    ...JSON.parse(row.snapshot),
  };
}
export function history(db, id, { order_prefix, city } = {}) {
  const prefix = order_prefix ? " AND substr(id,1,8)=?" : "";
  const scope = city ? " AND json_extract(snapshot,'$.restaurant.city')=?" : "";
  return db
    .prepare(
      "SELECT * FROM orders WHERE owner=?" +
        prefix +
        scope +
        " ORDER BY placed DESC, rowid DESC LIMIT 30",
    )
    .all(id, ...(order_prefix ? [order_prefix] : []), ...(city ? [city] : []))
    .map(present);
}
export function track(db, id, orderId, cancel = false) {
  const row = db
    .prepare("SELECT * FROM orders WHERE owner=? AND id=?")
    .get(id, orderId);
  check(row, "ORDER", "Order not found.", 404);
  if (cancel && !row.cancelled) {
    check(
      ["PLACED", "ACCEPTED"].includes(status(row)),
      "TOO_LATE",
      "The kitchen has already started this order.",
    );
    db.prepare("UPDATE orders SET cancelled=1 WHERE id=? AND owner=?").run(
      orderId,
      id,
    );
    row.cancelled = 1;
  }
  return present(row);
}
