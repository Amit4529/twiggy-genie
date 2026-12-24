import { dish, restaurant } from "./catalog.js";
import { checkDraft, endDraft, verifyQuote } from "./limits.js";
import { allow, checkTotal } from "./policy.js";
import { check, Problem } from "./errors.js";
import { profile } from "./profile.js";
import { user } from "./db.js";
export function summarize(db, u, lines = u.cart) {
  const items = lines.map(({ id, quantity }) => {
    check(
      Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 99,
      "QUANTITY",
      "Choose between 1 and 99 portions.",
    );
    const d = dish(db, id, u.profile);
    allow(d, u.profile);
    return { ...d, quantity };
  });
  const r = items.length
    ? restaurant(db, items[0].restaurant_id, u.profile)
    : null;
  check(
    items.every((d) => d.restaurant_id === r.id),
    "SPLIT",
    "Finish or clear the current cart before switching restaurants.",
  );
  check(!r || r.is_open, "CLOSED", "This restaurant is closed.");
  const total = items.reduce((s, x) => s + x.price * x.quantity, 0);
  checkTotal(total, u.profile);
  return {
    items,
    total,
    restaurant: r,
    eta_minutes: Math.max(0, ...items.map((x) => x.eta_minutes)),
    revision: u.revision,
  };
}
// A deleted menu row still has a stored line ID. Surface it for removal
// while keeping preview and placement on the strict summarize path.
export function viewCart(db, u) {
  try {
    return summarize(db, u);
  } catch (error) {
    if (error.code !== "DISH") throw error;
    const exists = db.prepare("SELECT 1 FROM dishes WHERE id=?");
    const available = [],
      unavailable = [];
    for (const item of u.cart)
      (exists.get(item.id) ? available : unavailable).push(item);
    return { ...summarize(db, u, available), unavailable };
  }
}
export function save(db, u, lines, { removing = false, request } = {}) {
  const next = { ...u, revision: u.revision + 1, cart: lines };
  const cart = removing ? viewCart(db, next) : summarize(db, next);
  verifyQuote(cart, request);
  if (!lines.length && !removing) endDraft(db, u);
  else if (!removing) checkDraft(db, u, cart, request?.guard?.max_total);
  if (
    !lines.length ||
    cart.unavailable?.length ||
    (u.cart[0] &&
      db
        .prepare("SELECT restaurant_id FROM dishes WHERE id=?")
        .get(u.cart[0].id)?.restaurant_id !== cart.restaurant?.id)
  )
    db.prepare("UPDATE users SET invite=NULL WHERE id=?").run(u.id);
  db.prepare("UPDATE users SET cart=?,revision=revision+1 WHERE id=?").run(
    JSON.stringify(lines),
    u.id,
  );
  db.prepare("DELETE FROM previews WHERE owner=?").run(u.id);
  // An explicit edit in this city supersedes any ineligible saved cart here.
  forgetSaved(db, u.id, u.profile.city);
  return cart;
}
export function change(db, u, a) {
  if (a.revision !== undefined)
    check(
      u.revision === a.revision,
      "CHANGED",
      "Your cart has changed. Check the latest items.",
      409,
    );
  if (a.mode === "replace") {
    check(
      a.revision !== undefined && u.cart.length,
      "CHANGED",
      "Review your current cart before replacing it.",
      409,
    );
    return save(db, u, [{ id: a.dish_id, quantity: a.quantity }], {
      request: a,
    });
  }
  if (a.mode === "clear") {
    if (!u.cart.length) {
      // End explicit order preferences without discarding a hidden, incompatible basket.
      endDraft(db, u);
      return summarize(db, u);
    }
    return save(db, u, []);
  }
  if (a.restaurant_id)
    check(
      dish(db, a.dish_id, u.profile).restaurant_id === a.restaurant_id,
      "MISMATCH",
      "Choose a dish from this restaurant.",
    );
  const existing = u.cart.find((i) => i.id === a.dish_id);
  const lines = u.cart.filter((i) => i.id !== a.dish_id);
  if (a.mode === "remove" || a.mode === "set")
    check(existing, "MISSING", "That item is no longer in the cart.");
  if (a.mode === "remove") {
    const count = a.quantity ?? existing.quantity;
    check(
      Number.isSafeInteger(count) && count >= 1 && count <= existing.quantity,
      "QUANTITY",
      "Check the number of portions to remove.",
    );
    const remaining =
      count === existing.quantity
        ? lines
        : u.cart.map((i) =>
            i.id === a.dish_id ? { ...i, quantity: i.quantity - count } : i,
          );
    return save(db, u, remaining, { removing: true });
  }
  if (a.replace_id) {
    check(
      u.cart.some((i) => i.id === a.replace_id) && a.replace_id !== a.dish_id,
      "MISSING",
      "Choose a different replacement for an item in your cart.",
    );
  }
  const qty =
    a.quantity ??
    (a.mode === "swap"
      ? u.cart.find((i) => i.id === a.replace_id)?.quantity
      : 1);
  check(
    Number.isInteger(qty) && qty > 0,
    "QUANTITY",
    "Choose a positive quantity.",
  );
  return save(
    db,
    u,
    [
      ...lines.filter((i) => i.id !== a.replace_id),
      {
        id: a.dish_id,
        quantity: qty + (a.mode === "set" ? 0 : (existing?.quantity ?? 0)),
      },
    ],
    { request: a },
  );
}
function forgetSaved(db, id, city) {
  db.prepare("DELETE FROM city_carts WHERE owner=? AND city=?").run(id, city);
}

function savedLines(db, id, city) {
  const row = db
    .prepare("SELECT cart FROM city_carts WHERE owner=? AND city=?")
    .get(id, city);
  return row ? JSON.parse(row.cart) : [];
}

// Profile updates run inside the caller's transaction. Only the active city can
// use MCP, checkout or a group invitation. Saved carts contain IDs and counts.
export function updateProfile(db, id, input) {
  const p = profile.parse(input);
  const u = user(db, id);
  let lines = u.cart;
  if (u.profile.city !== p.city) {
    if (lines.length) {
      db.prepare(
        "INSERT INTO city_carts(owner,city,cart) VALUES(?,?,?) ON CONFLICT(owner,city) DO UPDATE SET cart=excluded.cart",
      ).run(id, u.profile.city, JSON.stringify(lines));
    }
    lines = [];
  }
  if (lines.length) {
    // Never silently remove items when changing settings in the same city.
    summarize(db, { ...u, profile: p });
  } else {
    const saved = savedLines(db, id, p.city);
    if (saved.length) {
      try {
        summarize(db, { ...u, profile: p }, saved);
        lines = saved;
        forgetSaved(db, id, p.city);
      } catch (error) {
        // Never reactivate an incompatible dish or block the destination city.
        if (
          !(error instanceof Problem) ||
          ![
            "CLOSED",
            "DISH",
            "RESTAURANT",
            "ALLERGEN",
            "DIET",
            "BUDGET",
          ].includes(error.code)
        )
          throw error;
      }
    }
  }
  db.prepare(
    "UPDATE users SET profile=?,cart=?,revision=revision+1,invite=NULL WHERE id=?",
  ).run(JSON.stringify(p), JSON.stringify(lines), id);
  db.prepare("DELETE FROM previews WHERE owner=?").run(id);
  return p;
}
