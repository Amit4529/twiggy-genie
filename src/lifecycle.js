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
export async function history(db, id, { order_prefix, city } = {}) {
  const rows = await db.all(
    "SELECT * FROM orders WHERE owner=$1 AND ($2::text IS NULL OR substr(id,1,8)=$2) AND ($3::text IS NULL OR snapshot #>> '{restaurant,city}'=$3) ORDER BY placed DESC,sequence_no DESC LIMIT 30",
    id,
    order_prefix ?? null,
    city ?? null,
  );
  return rows.map(present);
}

export async function track(db, id, orderId, cancel = false) {
  const row = await db.get(
    "SELECT * FROM orders WHERE owner=$1 AND id=$2",
    id,
    orderId,
  );
  check(row, "ORDER", "Order not found.", 404);
  if (cancel && !row.cancelled) {
    check(
      ["PLACED", "ACCEPTED"].includes(status(row)),
      "TOO_LATE",
      "The kitchen has already started this order.",
    );
    await db.run(
      "UPDATE orders SET cancelled=1 WHERE id=$1 AND owner=$2",
      orderId,
      id,
    );
    row.cancelled = 1;
  }
  return present(row);
}
