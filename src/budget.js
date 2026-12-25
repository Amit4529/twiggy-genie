import { secret } from "./auth.js";
import { summarize } from "./cart.js";
import { draft } from "./limits.js";
import { check } from "./errors.js";

// Called only in commerce's write transaction. Budget approval is independent
// of order placement and cannot be replayed against another profile or cart.
export async function manageBudget(db, u, args) {
  const active = await draft(db, u);
  const saved = u.profile.budget;
  const current = Math.min(saved, active.limit ?? Infinity);
  const info = {
    saved_budget: saved,
    order_limit: current,
    revision: u.revision,
  };
  if (args.mode === "view")
    return {
      ...info,
      status: "current",
      message: `Your saved budget is ₹${saved}. This order’s limit is ₹${current}.`,
    };
  if (args.mode === "propose") {
    const amount = args.budget;
    if (u.cart.length)
      await summarize(db, { ...u, profile: { ...u.profile, budget: amount } });
    const approval_id = secret(),
      expires_at = Date.now() + 120000;
    await db.run(
      "INSERT INTO budget_proposals(owner,approval,amount,revision,limits,expires) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(owner) DO UPDATE SET approval=excluded.approval,amount=excluded.amount,revision=excluded.revision,limits=excluded.limits,expires=excluded.expires",
      u.id,
      approval_id,
      amount,
      u.revision,
      JSON.stringify(active),
      expires_at,
    );
    return {
      ...info,
      status: "pending",
      approval_id,
      expires_at,
      proposed_budget: amount,
      message: `Change your saved budget from ₹${saved} to ₹${amount} and set this order’s limit to ₹${amount}? This affects future orders, closes group links and invalidates earlier checkout previews. It won’t place an order.`,
    };
  }
  if (args.mode === "cancel") {
    await db.run(
      "DELETE FROM budget_proposals WHERE owner=$1 AND approval=$2",
      u.id,
      args.approval_id,
    );
    return {
      ...info,
      status: "cancelled",
      message: "Your budget is unchanged.",
    };
  }
  const row = await db.get(
    "SELECT * FROM budget_proposals WHERE owner=$1 AND approval=$2 AND expires>$3 AND revision=$4",
    u.id,
    args.approval_id,
    Date.now(),
    u.revision,
  );
  check(
    row && row.amount === args.budget && row.limits === JSON.stringify(active),
    "STALE_BUDGET",
    "The budget proposal expired or your cart or limits changed. Request the change again.",
    409,
  );
  const profile = { ...u.profile, budget: row.amount };
  if (u.cart.length) await summarize(db, { ...u, profile });
  await db.run(
    "UPDATE users SET profile=$1,revision=revision+1,invite=NULL,invite_expires=NULL WHERE id=$2",
    JSON.stringify(profile),
    u.id,
  );
  if (active.limit !== undefined)
    await db.run(
      "UPDATE order_limits SET constraints_json=$1 WHERE owner=$2 AND city=$3",
      JSON.stringify({ ...active, limit: row.amount }),
      u.id,
      profile.city,
    );
  await db.run("DELETE FROM previews WHERE owner=$1", u.id);
  await db.run("DELETE FROM budget_proposals WHERE owner=$1", u.id);
  return {
    status: "updated",
    saved_budget: row.amount,
    order_limit: row.amount,
    revision: u.revision + 1,
    message: `Your saved budget and this order’s limit are now ₹${row.amount}. Your cart items are unchanged. No order was placed.`,
  };
}
