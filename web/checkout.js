import {
  $,
  state,
  tool,
  esc,
  icon,
  button,
  panel,
  notice,
  beginNavigation,
} from "./core.js";
import { stepper } from "./menu.js";
export async function sync() {
  let cart;
  try {
    cart = await tool("view_cart");
  } catch (error) {
    if (
      !["CLOSED", "RESTAURANT", "DISH", "BUDGET", "ALLERGEN", "DIET"].includes(
        error.code,
      )
    )
      throw error;
    state.cartIssue = error.message;
    state.cart = { items: [], total: 0 };
    $("#count").textContent = "!";
    $("#dock").innerHTML =
      button("Review unavailable cart", "cart", "mini-cart") +
      button(icon("sparkles") + " Genie", "chat", "genie");
    return;
  }
  applyCart(cart);
}
export function applyCart(cart) {
  if ((state.cart.revision ?? -1) > cart.revision) return;
  delete state.cartIssue;
  if (!cart.items.length || cart.unavailable?.length) state.me.sharing = false;
  state.cart = cart;
  const note = $("#saved-cart-note");
  if (cart.items.length) state.me.savedCartOnHold = false;
  note.hidden = !state.me.savedCartOnHold;
  if (!note.hidden)
    note.textContent = `Your saved ${state.me.profile.city} cart doesn’t match the current menu or preferences. Save compatible preferences to restore it. Starting a new cart here replaces it.`;
  const count = [...cart.items, ...(cart.unavailable ?? [])].reduce(
    (n, d) => n + d.quantity,
    0,
  );
  $("#count").textContent = count;
  $("#dock").innerHTML =
    (count
      ? button(
          icon("shopping-bag") + " " + count + " · ₹" + cart.total,
          "cart",
          "mini-cart",
        )
      : "") + button(icon("sparkles") + " Genie", "chat", "genie");
}
export function summary(cart, edit = false) {
  return `<div class="receipt"><h3>${esc(cart.restaurant.name)}</h3>${cart.items.map((i) => `<div class="line"><span>${esc(i.name)}<small>₹${i.price} × ${i.quantity}</small></span>${edit ? stepper(i, i.quantity) : ""}<b>₹${i.quantity * i.price}</b></div>`).join("")}<div class="row total"><strong>Total</strong><strong>₹${cart.total}</strong></div><p>${icon("clock-3")} ${cart.eta_minutes} minutes · ${esc(cart.address || state.me.profile.address)}</p></div>`;
}
export function renderCart() {
  const cart = state.cart;
  if (state.cartIssue)
    return panel(
      "cart",
      "Review your cart",
      "<p>" +
        esc(state.cartIssue) +
        "</p><p>Some items are no longer available under your current settings.</p>",
      button("Clear unavailable cart", "clear") +
        button("Keep items", "close", "secondary"),
    );
  if (cart.unavailable?.length)
    return panel(
      "cart",
      "Review unavailable items",
      "<p>Remove these unavailable items before checkout. The total only includes available dishes.</p>" +
        cart.unavailable
          .map(
            (i) =>
              `<button class="secondary" data-unavailable="${esc(i.id)}">Remove unavailable item ${esc(i.id)} × ${i.quantity}</button>`,
          )
          .join("") +
        (cart.items.length ? summary(cart) : ""),
      button("Keep items", "close", "secondary"),
    );
  if (!cart.items.length)
    return panel(
      "cart",
      "Your cart",
      `<div class="empty">${icon("shopping-bag")}<h3>Ready when you are</h3><p>Choose a dish from a menu or ask Genie.</p>${button("Browse food", "close")}</div>`,
    );
  panel(
    "cart",
    "Your cart",
    summary(cart, true) +
      `<p>₹${state.me.profile.budget - cart.total} remaining in your budget</p>${button(icon("users-round") + " Start group order", "invite", "secondary")}${state.me.sharing ? button("Close group link", "revoke", "secondary") : ""}${button("Clear cart", "clear", "text-link")}`,
    button("Review order · ₹" + cart.total, "preview"),
  );
}
export async function review() {
  const current = beginNavigation();
  const p = await tool("preview_order");
  if (!current()) return;
  if (p.revision !== state.cart.revision) {
    await sync();
    if (current()) renderCart();
    return notice("The cart changed. Review it again.");
  }
  state.preview = p;
  panel(
    "preview",
    "Review your order",
    summary(p) +
      "<p>This is a simulated delivery. No payment will be taken.</p>",
    button("Yes, place order · ₹" + p.total, "confirm") +
      button("Edit cart", "cart", "secondary"),
  );
}
export async function confirm() {
  const current = beginNavigation();
  const id = state.preview?.confirmation_id;
  state.preview = null;
  if (!id) return review();
  let order;
  try {
    order = await tool("place_order", { confirmation_id: id });
    if (
      !order.requires_second_confirmation &&
      (!order.order_id || !order.items || !order.status)
    )
      throw Error("Incomplete order receipt.");
  } catch (error) {
    if (current() && (!error.status || error.status >= 500)) {
      panel(
        "uncertain",
        "Check your orders",
        "<p>We lost the connection before receiving a receipt. Check your orders before trying again.</p>",
        button("Check orders", "orders"),
      );
      return;
    }
    throw error;
  }
  if (order.requires_second_confirmation) {
    if (!current()) return;
    state.preview = order;
    return panel(
      "preview",
      "Confirm high-value order",
      `<h3>₹${order.total} is above ₹2,000</h3><p>Do you want to place this order?</p>`,
      button("Confirm again · ₹" + order.total, "confirm") +
        button("Go back", "cart", "secondary"),
    );
  }
  // Placement is final. Neither a failed cart read nor a failed history read
  // should resurrect the checkout button or ask the customer to retry a write.
  state.orders = [
    order,
    ...state.orders.filter((o) => o.order_id !== order.order_id),
  ];
  if (current()) showOrders();
  else notice("Order #" + order.order_id.slice(0, 8) + " placed");
  const [cart, history] = await Promise.allSettled([sync(), orders(true)]);
  if (
    state.view === "orders" &&
    (cart.status === "rejected" || history.status === "rejected")
  ) {
    const action = cart.status === "rejected" ? "refreshReceipt" : "orders";
    $(".foot")?.remove();
    $("#panel").insertAdjacentHTML(
      "beforeend",
      '<div class="foot"><p role="status">Order placed. Some updates could not load.</p>' +
        button("Retry loading updates", action, "secondary") +
        "</div>",
    );
  }
}
export async function orders(background = false) {
  if (background && state.view !== "orders") return;
  const current = beginNavigation();
  const result = await tool("list_orders");
  if (!current()) return;
  state.orders = result.orders;
  showOrders();
}
function showOrders() {
  panel(
    "orders",
    "Your orders",
    state.orders
      .map(
        (o) =>
          `<section class="ticket"><div class="row"><b class="status">${o.status.replaceAll("_", " ")}</b><small>#${o.order_id.slice(0, 8)}</small></div>${summary(o)}${["PLACED", "ACCEPTED"].includes(o.status) ? `<button data-cancel="${o.order_id}" class="secondary">Cancel order</button>` : ""}</section>`,
      )
      .join("") ||
      "<p>No orders yet. Your live delivery progress will appear here.</p>",
  );
}
