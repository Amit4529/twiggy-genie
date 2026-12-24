import { checkDraft, verifyQuote } from "./limits.js";
import { randomUUID } from "node:crypto";
import { secret } from "./auth.js";
import { save, summarize } from "./cart.js";
import { check } from "./errors.js";
import { track } from "./lifecycle.js";
export function preview(db, u, args = {}) {
  check(
    args.revision === undefined || args.revision === u.revision,
    "CHANGED",
    "Review your current cart.",
    409,
  );
  const cart = summarize(db, u);
  checkDraft(db, u, cart);
  verifyQuote(cart, args);
  check(cart.items.length, "EMPTY", "Your cart is empty. Choose a dish first.");
  const confirmation_id = secret();
  const expires_at = Date.now() + 300000;
  const snapshot = { ...cart, address: u.profile.address };
  db.prepare(
    "INSERT OR REPLACE INTO previews(id,owner,revision,snapshot,expires) VALUES(?,?,?,?,?)",
  ).run(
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
export function place(db, u, id) {
  const row = db
    .prepare(
      "SELECT * FROM previews WHERE owner=? AND id=? AND expires>? AND revision=?",
    )
    .get(u.id, id, Date.now(), u.revision);
  check(
    row,
    "CONFIRMATION",
    "This preview expired or changed. Review your cart again.",
    409,
  );
  const cart = summarize(db, u);
  checkDraft(db, u, cart);
  check(
    row.snapshot === JSON.stringify({ ...cart, address: u.profile.address }),
    "CHANGED",
    "Please preview the updated cart.",
    409,
  );
  // A second user decision requires a different token. Retries of the first call cannot pay.
  if (cart.total > 2000 && !row.repeated) {
    const next = secret();
    db.prepare("UPDATE previews SET id=?,repeated=1 WHERE id=?").run(next, id);
    return {
      requires_second_confirmation: true,
      confirmation_id: next,
      total: cart.total,
      expires_at: row.expires,
    };
  }
  const orderId = randomUUID();
  db.prepare(
    "INSERT INTO orders(id,owner,placed,snapshot) VALUES(?,?,?,?)",
  ).run(orderId, u.id, Date.now(), row.snapshot);
  save(db, u, []);
  db.prepare("UPDATE users SET invite=NULL WHERE id=?").run(u.id);
  return track(db, u.id, orderId);
}
