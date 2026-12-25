import { dish, loadCartItems } from "./catalog.js";
import { checkDraft, endDraft, verifyQuote } from "./limits.js";
import { allow, checkTotal } from "./policy.js";
import { check, Problem } from "./errors.js";
import { profile } from "./profile.js";
import { user } from "./db.js";
export async function summarize(db, u, lines = u.cart) {
  const products = await loadCartItems(
    db,
    lines.map((line) => line.id),
  );
  return quoteCart(products, u, lines);
}
export function quoteCart(products, u, lines) {
  const items = [];
  let r = null;
  for (const { id, quantity } of lines) {
    check(
      Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 99,
      "QUANTITY",
      "Choose between 1 and 99 portions.",
    );
    const { d, kitchen } = products(id, u.profile);
    r ??= kitchen;
    allow(d, u.profile);
    items.push({ ...d, quantity });
  }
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
export async function viewCart(db, u) {
  try {
    return await summarize(db, u);
  } catch (error) {
    if (error.code !== "DISH") throw error;
    const available = [],
      unavailable = [];
    for (const line of u.cart) {
      try {
        await dish(db, line.id, u.profile);
        available.push(line);
      } catch (e) {
        if (e.code !== "DISH") throw e;
        unavailable.push(line);
      }
    }
    return { ...(await summarize(db, u, available)), unavailable };
  }
}
export async function save(db, u, lines, { removing = false, request } = {}) {
  const next = { ...u, revision: u.revision + 1, cart: lines };
  const cart = removing ? await viewCart(db, next) : await summarize(db, next);
  verifyQuote(cart, request);
  if (!lines.length && !removing) await endDraft(db, u);
  else if (!removing) await checkDraft(db, u, cart, request?.guard?.max_total);
  if (
    !lines.length ||
    cart.unavailable?.length ||
    (u.cart[0] &&
      (
        await db.get(
          "SELECT restaurant_id FROM dishes WHERE id=$1",
          u.cart[0].id,
        )
      )?.restaurant_id !== cart.restaurant?.id)
  )
    await db.run("UPDATE users SET invite=NULL WHERE id=$1", u.id);
  await db.run(
    "UPDATE users SET cart=$1,revision=revision+1 WHERE id=$2",
    JSON.stringify(lines),
    u.id,
  );
  await db.run("DELETE FROM previews WHERE owner=$1", u.id);
  // An explicit edit in this city supersedes any ineligible saved cart here.
  await forgetSaved(db, u.id, u.profile.city);
  return cart;
}
export async function change(db, u, a) {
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
      await endDraft(db, u);
      return summarize(db, u);
    }
    return save(db, u, []);
  }
  if (a.restaurant_id)
    check(
      (await dish(db, a.dish_id, u.profile)).restaurant_id === a.restaurant_id,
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
async function forgetSaved(db, id, city) {
  await db.run("DELETE FROM city_carts WHERE owner=$1 AND city=$2", id, city);
}

async function savedLines(db, id, city) {
  const row = await db.get(
    "SELECT cart FROM city_carts WHERE owner=$1 AND city=$2",
    id,
    city,
  );
  return row ? JSON.parse(row.cart) : [];
}

// Profile updates run inside the caller's transaction. Only the active city can
// use MCP, checkout or a group invitation. Saved carts contain IDs and counts.
export async function updateProfile(db, id, input) {
  const p = profile.parse(input);
  const u = await user(db, id, true);
  let lines = u.cart;
  if (u.profile.city !== p.city) {
    if (lines.length) {
      await db.run(
        "INSERT INTO city_carts(owner,city,cart) VALUES($1,$2,$3) ON CONFLICT(owner,city) DO UPDATE SET cart=excluded.cart",
        id,
        u.profile.city,
        JSON.stringify(lines),
      );
    }
    lines = [];
  }
  if (lines.length) {
    // Never silently remove items when changing settings in the same city.
    await summarize(db, { ...u, profile: p });
  } else {
    const saved = await savedLines(db, id, p.city);
    if (saved.length) {
      try {
        await summarize(db, { ...u, profile: p }, saved);
        lines = saved;
        await forgetSaved(db, id, p.city);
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
  await db.run(
    "UPDATE users SET profile=$1,cart=$2,revision=revision+1,invite=NULL WHERE id=$3",
    JSON.stringify(p),
    JSON.stringify(lines),
    id,
  );
  await db.run("DELETE FROM previews WHERE owner=$1", id);
  return p;
}
