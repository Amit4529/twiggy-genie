import { randomBytes } from "node:crypto";
import { digest } from "./auth.js";
import { user, atomic } from "./db.js";
import { change, summarize } from "./cart.js";
import { allow } from "./policy.js";
import { dish, menu } from "./catalog.js";
import { check } from "./errors.js";
export function invite(db, id, close = false) {
  return atomic(db, () => createInvite(db, id, close));
}
async function createInvite(db, id, close = false) {
  const u = await user(db, id, true);
  check(
    close || u.cart.length,
    "EMPTY",
    "Add a dish first to choose the group restaurant.",
  );
  const code = randomBytes(24).toString("base64url");
  await db.run(
    "UPDATE users SET invite=$1,invite_expires=$2 WHERE id=$3",
    close ? null : digest(code),
    Date.now() + 3600000,
    id,
  );
  await db.run("DELETE FROM previews WHERE owner=$1", id);
  return { code: close ? null : code };
}
export function shared(db, guest, code, addition, summaryOnly = false) {
  return atomic(db, async () => {
    const owner = await db.get(
      "SELECT id FROM users WHERE invite=$1 AND invite_expires>$2 FOR UPDATE",
      digest(code),
      Date.now(),
    );
    check(owner, "INVITE", "This group link has closed.", 404);
    const u = await user(db, owner.id);
    const initial = await summarize(db, u);
    const r = initial.restaurant;
    check(r, "EMPTY", "The host has cleared this cart.");
    if (summaryOnly)
      return {
        revision: initial.revision,
        total: initial.total,
        restaurant: { name: r.name },
        items: initial.items.map(({ name, quantity }) => ({ name, quantity })),
      };
    const p = (await user(db, guest)).profile;
    if (addition) {
      const item = await dish(db, addition.dish_id, u.profile);
      allow(item, p);
      await change(db, u, addition);
    }
    const cart = addition
      ? await summarize(db, await user(db, owner.id))
      : initial;
    const dishes = (await menu(db, r.id, u.profile)).dishes.filter((d) => {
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
