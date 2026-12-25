import { $, state, tool, esc, icon, button } from "./core.js";
import { photo, categories } from "./photos.js";
import { heart } from "./personal.js";
let seq = 0;
export function cravings() {
  const cities = state.options.cuisines[state.me.profile.city];
  const picks = [
    ...cities.map((c) => [c, c]),
    ...["Idli", "Chicken", "Rice", "Chole", "Dosa", "Paneer"]
      .filter((label) =>
        cities.some((c) => state.options.terms[c]?.includes(label)),
      )
      .map((c) => [c, ""]),
  ].slice(0, 8);
  const imgs = {
    Dosa: "South Indian",
    Idli: "South Indian",
    Paneer: "North Indian",
    Rice: "North Indian",
    Chicken: "North Indian",
    Chole: "North Indian",
  };
  const hours = Number(
    new Date().toLocaleString("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }),
  );
  const heading =
    hours >= 5 && hours < 11
      ? "Breakfast picks"
      : hours >= 11 && hours < 16
        ? "Lunch picks"
        : hours >= 16 && hours < 19
          ? "Evening bites"
          : "Dinner picks";
  $("#recommend").innerHTML =
    `<div class="row"><h2>Explore the menu</h2><button data-ask="Suggest food for now" class="text-link">${icon("sparkles")} ${heading} ${icon("arrow-right")}</button></div><div class="categories">${picks.map(([label, c]) => `<button data-category="${esc(label)}"><span class="circle">${photo(c || imgs[label], "", label)}</span>${esc(label)}</button>`).join("")}</div>`;
}
function cover(r, query) {
  const best = r.top_dishes?.[0]?.name;
  const matched = query && best?.toLowerCase().includes(query.toLowerCase());
  return photo(r.cuisine, r.id, matched ? best : "");
}
export async function discover(reveal = false) {
  const n = ++seq;
  const q = $("#search").value.trim();
  const f = state.filters;
  const query = { ...f, ...(q ? { query: q } : {}), include_closed: true };
  if (state.sort === "speed") query.rank_by = "eta";
  if (state.sort === "price") query.rank_by = "price";
  if (Object.hasOwn(categories, q)) {
    query.cuisine = q;
    delete query.query;
  }
  let all, guidance;
  try {
    ({ restaurants: all, guidance } = await tool("search_restaurants", query));
  } catch {
    if (n !== seq || q !== $("#search").value.trim()) return;
    $("#search-count").textContent = "Retry";
    $("#search-count").hidden = !q;
    $("#cards").innerHTML =
      '<div class="empty"><h3>Couldn’t load restaurants</h3>' +
      button("Retry loading restaurants", "find", "secondary") +
      "</div>";
    $("#kitchen-count").textContent = "Please try again.";
    if (reveal) revealResults();
    return;
  }
  const restaurants = state.savedOnly
    ? all.filter((r) => state.favorites.includes(r.id))
    : all;
  if (n !== seq || q !== $("#search").value.trim()) return;
  $("#search-count").hidden = !q;
  $("#search-count").textContent =
    restaurants.length === 1 ? "1 kitchen" : restaurants.length + " kitchens";
  state.results = restaurants;
  const open = restaurants.filter((r) => r.is_open).length;
  $("#kitchen-count").textContent =
    `${state.me.profile.city} · ${open} open · ${restaurants.length} ${restaurants.length === 1 ? "restaurant" : "restaurants"}`;
  $("#title").textContent = q
    ? "Results for “" + q + "”"
    : state.savedOnly
      ? "Saved restaurants"
      : "Restaurants near you";
  const filters = [
    ["veg", true, "Veg only"],
    ["min_rating", 4.2, (f.min_rating ?? 4.2) + "+ rated"],
    ["max_eta_minutes", 30, "Within " + (f.max_eta_minutes ?? 30) + " min"],
    ["max_price", 300, "Up to ₹" + (f.max_price ?? 300)],
    ...(f.cuisine ? [["cuisine", null, f.cuisine]] : []),
  ];
  $("#filters").innerHTML =
    `<button data-action="saved" class="chip ${state.savedOnly ? "on" : ""}" aria-pressed="${!!state.savedOnly}">${icon("heart")} Saved${state.favorites.length ? " · " + state.favorites.length : ""}</button>` +
    filters
      .map(
        ([key, value, label]) =>
          `<button data-filter="${key}" data-value="${value}" class="chip ${Object.hasOwn(f, key) ? "on" : ""}" aria-pressed="${Object.hasOwn(f, key)}">${key === "veg" ? '<i class="veg"></i>' : ""}${esc(label)}</button>`,
      )
      .join("") +
    button(icon("sliders-horizontal") + " Filters", "filters", "chip");
  $("#cards").innerHTML =
    restaurants
      .map(
        (r) =>
          `<article class="restaurant-card"><button class="card ${!r.is_open ? "closed" : ""}" data-menu="${r.id}"><div class="cover">${cover(r, query.query)}<span class="eta">${icon("clock-3")} ${r.is_open ? r.offer.eta_minutes + " min" : "Closed"}</span></div><div class="card-copy"><div class="row"><strong>${esc(r.name)}</strong><b class="rating">★ ${r.rating.toFixed(1)}</b></div><p>${esc(r.cuisine)} <span>·</span> ${r.distance_km} km</p><p class="price">${state.sort === "speed" ? "Fastest" : "From"} ₹${r.offer.price} ${q ? "· " + r.matches + (r.matches === 1 ? " match" : " matches") : ""}</p></div></button>${heart(r)}</article>`,
      )
      .join("") ||
    `<div class="empty">${icon("search-x")}<h3>${state.savedOnly ? "No saved kitchens here yet" : "No matching kitchens"}</h3><p>${state.savedOnly ? "Tap a heart to save a restaurant in your city." : esc(guidance?.message ?? "Try another search or check your profile budget.")}</p>${button("Reset search", "reset")}</div>`;
  if (reveal) revealResults();
}
function revealResults() {
  if ($("#panel").open) return;
  $("#title").focus({ preventScroll: true });
  $("#browse").scrollIntoView({
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
    block: "start",
  });
}
