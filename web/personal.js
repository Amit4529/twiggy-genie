import { $, api, tool, icon, state, esc, notice } from "./core.js";
import { photo } from "./photos.js";
import { sync } from "./checkout.js";
export async function loadAccount() {
  const [me, favorites] = await Promise.all([api("me"), api("favorites")]);
  state.me = me;
  state.favorites = favorites;
  // Publish the signed-in header only once its real cart and history are ready.
  if (me.kind === "member") state.chat = await api("conversation");
  await sync();
  $("#city").textContent = me.profile.city;
  if (me.kind === "member") {
    const el = $("#avatar");
    const first = me.name || me.email.split("@")[0];
    el.dataset.action = "profile";
    el.setAttribute("aria-label", "Account and preferences for " + first);
    el.innerHTML = `<b>${esc(first[0].toUpperCase())}</b><span>${esc(first)}</span>${icon("chevron-down")}`;
    $(".kicker").innerHTML = icon("sparkles") + " Welcome back, " + esc(first);
  }
  const cap = Math.min(me.profile.budget, 300);
  $(".ideas").innerHTML =
    `<button data-ask="Suggest something spicy up to ${cap}">Spicy up to ₹${cap}</button><button data-ask="Show me quick ${me.profile.diet === "jain" ? "jain" : "veg"} food">Quick &amp; ${me.profile.diet === "jain" ? "Jain" : "veg"}</button><button data-ask="Suggest a dessert">Desserts</button>`;
}
export async function personal() {
  const { orders } = await tool("list_orders");
  const latest = orders.find(
    (o) =>
      o.status !== "CANCELLED" && o.restaurant.city === state.me.profile.city,
  );
  const el = $("#personal");
  if (!latest) {
    el.innerHTML = "";
    return;
  }
  const active = latest.status !== "DELIVERED";
  const status = {
    PLACED: "Order placed",
    ACCEPTED: "Restaurant accepted",
    PREPARING: "In the kitchen",
    OUT_FOR_DELIVERY: "On the way",
  };
  const r = latest.restaurant;
  const headline = active ? status[latest.status] : "Your last order";
  el.innerHTML = `<div class="activity"><div class="thumb">${photo(r.cuisine, r.id, latest.items[0].name)}</div><div><small>${icon(active ? "bike" : "history")} ${headline}</small><strong>${esc(r.name)}</strong><p>${latest.items.map((d) => d.quantity + " × " + esc(d.name)).join(", ")} · ₹${latest.total}</p></div><button class="chip" ${active ? 'data-action="orders"' : 'data-menu="' + r.id + '"'}>${active ? "Track order" : "See menu"} ${icon("arrow-right")}</button></div>`;
}
export function heart(r) {
  const on = state.favorites.includes(r.id);
  return `<button data-save="${r.id}" class="heart" aria-pressed="${on}" aria-label="${on ? "Unsave" : "Save"} ${esc(r.name)}">${on ? "♥" : icon("heart")}</button>`;
}
export async function toggleSaved(id) {
  const on = state.favorites.includes(id);
  state.favorites = await api("favorites/" + id, null, on ? "DELETE" : "PUT");
  notice(
    on
      ? "Removed from saved restaurants"
      : state.me.email
        ? "Saved to your account"
        : "Saved for this visit. Create an account to keep it.",
  );
}
