import mark from "./images/mark.svg";
import { state, esc, panel, button, icon, $ } from "./core.js";
const options = (values, current) =>
  values
    .map(
      (v) =>
        `<option value="${esc(v)}" ${v === current ? "selected" : ""}>${esc(v)}</option>`,
    )
    .join("");
export function profile() {
  const p = state.me.profile;
  panel(
    "profile",
    "Delivery & preferences",
    `<div class="account">${icon("user-round")} ${esc(state.me.name || state.me.email || "Guest session")}${state.me.email ? button("Sign out", "logout", "text-link") : button("Sign in", "login", "text-link")}</div>
 ${state.me.name ? "<p>" + esc(state.me.email) + "</p>" : ""}
 ${state.me.email ? button(icon("plug") + " Connect AI assistants " + icon("chevron-right"), "assistants", "assistant-entry") : ""}
 <form id="profile-form" class="stack">
 <label>Delivery city<select name="city">${options(Object.keys(state.options.cities), p.city)}</select></label>
 <p id="city-note" aria-live="polite">Each city has its own cart. We’ll recheck items when you return.</p>
 <label>Address<input name="address" required maxlength="180" value="${esc(p.address)}"></label>
 <details><summary>Delivery coordinates for ETA</summary><p>Defaults to the city centre. You can enter exact coordinates.</p><div class="row"><label>Latitude<input type="number" step="any" name="lat" required value="${p.lat}"></label><label>Longitude<input type="number" step="any" name="lng" required value="${p.lng}"></label></div></details>
 <div class="row"><label>Diet<select name="diet">${options(["veg", "jain", "eggetarian", "nonveg"], p.diet)}</select></label><label>Budget (₹)<input name="budget" type="number" min="1" max="1000000" required value="${p.budget}"></label></div>
 <fieldset><legend>Avoid these allergens</legend><div class="checks">${state.options.allergens.map((v) => `<label><input type="checkbox" name="allergens" value="${v}" ${p.allergens.includes(v) ? "checked" : ""}>${esc(v.replace("_", " "))}</label>`).join("")}</div></fieldset>
 <p>We check listed allergens only. Dietary filters apply to every menu. Changing your profile closes group links.</p>
 <button class="primary">Save preferences</button></form>${!state.me.email ? button("Create an account", "signup", "secondary") : ""}`,
  );
  state.profileSnapshot = profileSnapshot($("#profile-form"));
}
function profileSnapshot(form) {
  return new URLSearchParams(new FormData(form)).toString();
}
export function protectProfile(next) {
  const form = $("#profile-form");
  if (state.view !== "profile" || !form) return false;
  if (form.dataset.pending) return true;
  if (profileSnapshot(form) === state.profileSnapshot) return false;
  $("#unsaved")?.remove();
  form.parentElement.insertAdjacentHTML(
    "beforeend",
    '<section id="unsaved" class="stack" role="group" aria-labelledby="save-title"><h3 id="save-title">Save your changes?</h3><p>Your delivery preferences only apply once saved.</p>' +
      button("Save and continue", "saveNext") +
      button("Discard changes", "discard", "secondary") +
      button("Go back", "backToProfile", "text-link") +
      "</section>",
  );
  $("#unsaved").dataset.next = next;
  $("#unsaved [data-action=saveNext]").focus();
  return true;
}
export function auth(mode) {
  const register = mode === "signup";
  const accountNote = register
    ? "Your delivery preferences will be used for the new account. Guest orders and chats stay separate."
    : "Sign in to see your saved restaurants, orders and cart on this device.";
  panel(
    mode,
    register ? "Create your account" : "Welcome back",
    `<div class="auth-art"><img src="${mark}" alt="" width="52" height="52"></div>
 <div class="auth-switch">${register ? "Already a member?" : "New to Twiggy?"} ${button(register ? "Sign in" : "Create account", register ? "login" : "signup", "text-link")}</div>
 <p>${accountNote}</p>
 <form class="stack" id="auth-form">
 ${register ? '<label>First name<input name="name" required maxlength="50" autocomplete="given-name" placeholder="Your first name"></label>' : ""}
 <label>Email address<input type="email" name="email" required maxlength="254" autocomplete="email" placeholder="you@example.com"></label>
 <label>Password<span class="password"><input type="password" name="password" minlength="10" maxlength="128" required placeholder="10 characters or more" autocomplete="${register ? "new-password" : "current-password"}"><button type="button" aria-label="Show password" data-action="reveal">${icon("eye")}</button></span></label>
 ${register ? '<label class="row"><input type="checkbox" name="keepGuest"> Copy my current guest cart and saved restaurants</label>' : ""}
 <div id="auth-error" role="alert"></div>
 <button class="primary">${register ? "Create account" : "Sign in"} ${icon("arrow-right")}</button>
 </form>
 ${button("Continue as guest", "close", "secondary")}
 <p class="privacy">${icon("lock-keyhole")} ${register ? "Use a unique password for Twiggy." : "Signing in opens your account cart. Guest items stay separate."}</p>`,
  );
}
export function filters() {
  const f = state.filters;
  panel(
    "filters",
    "Filter restaurants",
    `<form id="filters-form" class="stack">
 <label>Sort by<select name="sort">${options(["rating", "speed", "price"], state.sort)}</select></label>
 <label>Cuisine<select name="cuisine"><option value="">All cuisines</option>${options(state.options.cuisines[state.me.profile.city], f.cuisine)}</select></label>
 <label>Dish price up to ₹<input type="number" name="max_price" min="1" value="${f.max_price ?? ""}"></label>
 <label>Deliver within (minutes)<input type="number" name="max_eta_minutes" min="1" value="${f.max_eta_minutes ?? ""}"></label>
 <label>Minimum rating<input type="number" name="min_rating" min="0" max="5" step="0.1" value="${f.min_rating ?? ""}"></label>
 <button class="primary">Apply filters</button></form>${button("Reset all", "reset", "secondary")}`,
  );
}
