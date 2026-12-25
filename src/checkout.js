import { checkDraft, verifyQuote } from "./limits.js";
import { randomUUID } from "node:crypto";
import { secret } from "./auth.js";
import { save, summarize } from "./cart.js";
import { check } from "./errors.js";
import { track } from "./lifecycle.js";
import { attachReview, requireReview } from "./mcp/links.js";
export async function preview(db, u, args = {}) {
  check(
    args.revision === undefined || args.revision === u.revision,
    "CHANGED",
    "Review your current cart.",
    409,
  );
  const cart = await summarize(db, u);
  await checkDraft(db, u, cart);
  verifyQuote(cart, args);
  check(cart.items.length, "EMPTY", "Your cart is empty. Choose a dish first.");
  const confirmation_id = secret();
  const expires_at = Date.now() + 300000;
  const snapshot = { ...cart, address: u.profile.address };
  await db.run("DELETE FROM previews WHERE owner=$1", u.id);
  await db.run(
    "INSERT INTO previews(id,owner,revision,snapshot,expires) VALUES($1,$2,$3,$4,$5)",
    confirmation_id,
    u.id,
    u.revision,
    JSON.stringify(snapshot),
    expires_at,
  );
  return {
    ...snapshot,
    confirmation_id,
    expires_at,
    requires_second_confirmation: cart.total > 2000,
  };
}
export async function place(db, u, id, link, args) {
  const row = await db.get(
    "SELECT * FROM previews WHERE owner=$1 AND id=$2 AND expires>$3 AND revision=$4 FOR UPDATE",
    u.id,
    id,
    Date.now(),
    u.revision,
  );
  check(
    row,
    "CONFIRMATION",
    "This preview expired or changed. Review your cart again.",
    409,
  );
  await requireReview(db, link, row, args);
  const cart = await summarize(db, u);
  await checkDraft(db, u, cart);
  check(
    row.snapshot === JSON.stringify({ ...cart, address: u.profile.address }),
    "CHANGED",
    "Please preview the updated cart.",
    409,
  );
  // A second user decision requires a different token. Retries of the first call cannot pay.
  if (cart.total > 2000 && !row.repeated) {
    const next = secret();
    await db.run("UPDATE previews SET id=$1,repeated=1 WHERE id=$2", next, id);
    return attachReview(db, link, {
      requires_second_confirmation: true,
      confirmation_id: next,
      total: cart.total,
      expires_at: row.expires,
    });
  }
  const orderId = randomUUID();
  await db.run(
    "INSERT INTO orders(id,owner,placed,snapshot) VALUES($1,$2,$3,$4)",
    orderId,
    u.id,
    Date.now(),
    row.snapshot,
  );
  await save(db, u, []);
  await db.run("UPDATE users SET invite=NULL WHERE id=$1", u.id);
  return track(db, u.id, orderId);
}
