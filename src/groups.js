import { randomBytes } from "node:crypto";
import { digest } from "./auth.js";
import { user, atomic } from "./db.js";
import { change, summarize } from "./cart.js";
import { allow } from "./policy.js";
import { dish, menu } from "./catalog.js";
import { check } from "./errors.js";
export function invite(db, id, close = false) {
  const u = user(db, id);
  check(
    close || u.cart.length,
    "EMPTY",
    "Add a dish first to choose the group restaurant.",
  );
  const code = randomBytes(24).toString("base64url");
  db.prepare("UPDATE users SET invite=?,invite_expires=? WHERE id=?").run(
    close ? null : digest(code),
    Date.now() + 3600000,
    id,
  );
  db.prepare("DELETE FROM previews WHERE owner=?").run(id);
  return { code: close ? null : code };
}
export function shared(db, guest, code, addition, summaryOnly = false) {
  return atomic(db, () => {
    const owner = db
      .prepare("SELECT id FROM users WHERE invite=? AND invite_expires>?")
      .get(digest(code), Date.now());
    check(owner, "INVITE", "This group link has closed.", 404);
    const u = user(db, owner.id);
    const initial = summarize(db, u);
    const r = initial.restaurant;
    check(r, "EMPTY", "The host has cleared this cart.");
    if (summaryOnly)
      return {
        revision: initial.revision,
        total: initial.total,
        restaurant: { name: r.name },
        items: initial.items.map(({ name, quantity }) => ({ name, quantity })),
      };
    const p = user(db, guest).profile;
    if (addition) {
      const item = dish(db, addition.dish_id, u.profile);
      allow(item, p);
      change(db, u, addition);
    }
    const cart = addition ? summarize(db, user(db, owner.id)) : initial;
    const dishes = menu(db, r.id, u.profile).dishes.filter((d) => {
      try {
        allow(d, p);
        return true;
      } catch {
        return false;
      }
    });
    return { cart, dishes };
  });
}
