import {
  $,
  state,
  beginNavigation,
  tool,
  esc,
  icon,
  button,
  panel,
} from "./core.js";
import { photo } from "./photos.js";
export function stepper(d, quantity = 0) {
  if (!quantity)
    return `<button class="add" data-plus="${d.id}">Add ${icon("plus")}</button>`;
  return `<div class="step" data-quantity="${quantity}"><button aria-label="Remove one" data-minus="${d.id}">−</button>${quantity}<button aria-label="Add one" data-plus="${d.id}">+</button></div>`;
}
export function row(d, r, group = false) {
  const qty = state.cart.items.find((i) => i.id === d.id)?.quantity ?? 0;
  return `<article class="dish"><div class="thumb">${photo(r.cuisine, r.id, d.name)}</div><div class="details"><small><i class="${d.veg_type === "veg" ? "veg" : "meat"}"></i> ${esc(d.veg_type)} ${d.jain_friendly ? "· Jain" : ""} · ★ ${d.rating}</small><h3>${esc(d.name)}</h3><strong>₹${d.price}</strong> · ${d.eta_minutes} min · Spice ${d.spice_level}/5<p>${d.allergens.length ? "Contains " + esc(d.allergens.join(", ").replaceAll("_", " ")) : "No allergens listed"}</p></div>${group ? `<button class="add" data-share="${d.id}">Add +</button>` : r.is_open ? stepper(d, qty) : ""}</article>`;
}
export async function openMenu(id) {
  const current = beginNavigation();
  const card = $('[data-menu="' + id + '"]');
  card?.setAttribute("aria-busy", "true");
  try {
    const menu = await tool("get_menu", { restaurant_id: id });
    if (!current()) return;
    state.menu = menu;
  } catch (e) {
    if (current()) throw e;
    return;
  } finally {
    card?.removeAttribute("aria-busy");
  }
  state.fullMenu = false;
  const search = $("#search").value.trim().toLowerCase();
  state.menuQuery = state.menu.dishes.some((d) =>
    d.name.toLowerCase().includes(search),
  )
    ? search
    : "";
  renderMenu();
}
function menuDishes() {
  const { veg, max_price, max_eta_minutes } = state.filters;
  return state.menu.dishes.filter(
    (d) =>
      state.fullMenu ||
      ((!veg || d.veg_type === "veg") &&
        (max_price == null || d.price <= max_price) &&
        (max_eta_minutes == null || d.eta_minutes <= max_eta_minutes)),
  );
}
export function toggleMenuFilters() {
  state.fullMenu = !state.fullMenu;
  renderMenu();
  $("[data-action=menuFilters]").focus({ preventScroll: true });
}
function menuFilters() {
  const { veg, max_price, max_eta_minutes } = state.filters;
  const labels = [
    veg && "Veg only",
    max_price && "Up to ₹" + max_price,
    max_eta_minutes && "Within " + max_eta_minutes + " min",
  ].filter(Boolean);
  if (!labels.length) return "";
  const text = state.fullMenu
    ? "Showing all dishes allowed by your profile"
    : labels.join(" · ");
  return (
    '<div class="menu-filters"><strong>' +
    esc(text) +
    "</strong>" +
    button(
      state.fullMenu ? "Reapply filters" : "Show full menu",
      "menuFilters",
      "text-link",
    ) +
    "</div>"
  );
}
export function renderMenu() {
  const { restaurant: r, dishes } = state.menu;
  const body = `<div class="menu-hero">${photo(r.cuisine, r.id)}<span>${esc(r.cuisine)} · ★ ${r.rating} · ${r.is_open ? "Open" : "Closed"}</span></div><p>${menuDishes().length} of ${dishes.length} dishes shown for your profile. Photos are illustrative.</p>${menuFilters()}<label class="search">${icon("search")}<input id="menu-search" type="search" placeholder="Search this menu" value="${esc(state.menuQuery)}"></label><div id="dishes"></div>`;
  panel(
    "menu",
    esc(r.name),
    body,
    state.cart.items.length
      ? button("View cart · ₹" + state.cart.total, "cart")
      : "",
  );
  filterMenu();
}
// A cart update should not replace the search field or the scrolled list.
export function updateMenuCart() {
  const el = $("#panel");
  const body = el.querySelector(".body");
  const y = body.scrollTop;
  for (const plus of el.querySelectorAll("[data-plus]")) {
    const id = plus.dataset.plus;
    const quantity = state.cart.items.find((i) => i.id === id)?.quantity ?? 0;
    const control = plus.closest(".step") ?? plus;
    const current = control === plus ? 0 : Number(control.dataset.quantity);
    if (quantity === current) continue;
    const focus = control.contains(document.activeElement);
    const minus = focus && document.activeElement.hasAttribute("data-minus");
    control.outerHTML = stepper({ id }, quantity);
    if (focus) {
      const next = minus && quantity ? "minus" : "plus";
      el.querySelector("[data-" + next + '="' + id + '"]').focus({
        preventScroll: true,
      });
    }
  }
  const foot = el.querySelector(".foot");
  if (!state.cart.items.length) foot?.remove();
  else {
    const text = "View cart · ₹" + state.cart.total;
    if (foot) foot.querySelector("button").textContent = text;
    else
      el.insertAdjacentHTML(
        "beforeend",
        '<div class="foot">' + button(text, "cart") + "</div>",
      );
  }
  body.scrollTop = y;
}
export function filterMenu() {
  const { restaurant: r } = state.menu;
  $("#dishes").innerHTML =
    menuDishes()
      .filter((d) =>
        d.name.toLowerCase().includes(state.menuQuery.toLowerCase()),
      )
      .map((d) => row(d, r))
      .join("") || "<p>No dishes match this search.</p>";
}
