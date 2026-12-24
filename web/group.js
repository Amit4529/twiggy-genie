import {
  state,
  close,
  beginNavigation,
  esc,
  api,
  panel,
  button,
  notice,
} from "./core.js";
import { row } from "./menu.js";
export async function invite() {
  const current = beginNavigation();
  const { code } = await api("invites", {});
  state.me.sharing = true;
  state.link = location.origin + "/#join=" + code;
  if (!current()) return;
  panel(
    "invite",
    "Group order",
    `<p>Anyone with this link can see the shared cart and add dishes from this kitchen for one hour. Only you can check out.</p><input aria-label="Invite link" readonly value="${esc(state.link)}">${button("Copy invitation", "copy")}${button("Close group link", "revoke", "secondary")}`,
  );
}
let session;
function stop() {
  clearTimeout(session?.timer);
  session?.read?.abort();
  session = null;
}
document.addEventListener("twiggy:view", ({ detail }) => {
  if (detail.previous === "group") stop();
});
function expired(error) {
  if (!["INVITE", "CLOSED", "EMPTY"].includes(error.code)) return false;
  stop();
  history.replaceState(null, "", location.pathname + location.search);
  panel(
    "group",
    "Group order",
    "<p>This invitation is no longer active. Ask the host for a new link.</p>",
    button("Browse restaurants", "close"),
  );
  return true;
}
function showCart(cart) {
  const slot = document.querySelector("#shared-summary");
  if (!slot || cart.revision <= session.revision) return;
  session.revision = cart.revision;
  slot.innerHTML = `<h3>${esc(cart.restaurant.name)} · ₹${cart.total}</h3><p>${cart.items.map((d) => d.quantity + " × " + esc(d.name)).join(", ")}</p>`;
}
function schedule(s) {
  if (session !== s) return;
  clearTimeout(s.timer);
  s.timer = setTimeout(() => refresh(s), 1500);
}
async function refresh(s) {
  if (session !== s || s.saving || s.read || document.hidden) return;
  const status = document.querySelector("#shared-status");
  const controls = document.querySelector("#shared-dishes");
  s.read = new AbortController();
  try {
    const cart = await api(
      s.path + "?summary=1",
      null,
      "GET",
      AbortSignal.any([s.read.signal, AbortSignal.timeout(5000)]),
    );
    if (session !== s) return;
    showCart(cart);
    status.textContent = "";
    controls.inert = false;
  } catch (error) {
    if (session !== s || s.read.signal.aborted || expired(error)) return;
    status.textContent = "Reconnecting to the shared cart…";
    controls.inert = true;
  } finally {
    s.read = null;
    if (!s.saving) schedule(s);
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && session) refresh(session);
});
async function addShared(dish_id) {
  const s = session;
  if (!s || s.saving) return;
  clearTimeout(s.timer);
  s.read?.abort();
  s.saving = true;
  const controls = document.querySelector("#shared-dishes");
  controls.inert = true;
  try {
    const { cart } = await api(s.path, { dish_id });
    if (session !== s) return;
    showCart(cart);
    notice("Added to the shared cart");
  } catch (error) {
    if (session === s && !expired(error)) throw error;
  } finally {
    s.saving = false;
    controls.inert = false;
    schedule(s);
  }
}
export async function group(dish_id) {
  if (dish_id) return addShared(dish_id);
  stop();
  const code = location.hash.slice(6);
  if (!/^[\w-]{32}$/.test(code)) {
    if (state.view === "group") close();
    return notice("Invalid invitation.");
  }
  const path = "group/" + code;
  const current = beginNavigation();
  if (state.view === "group")
    panel("group", "Group order", "<p>Loading invitation…</p>");
  let result;
  try {
    result = await api(path);
  } catch (error) {
    if (current() && !expired(error)) throw error;
    return;
  }
  if (!current()) return;
  const { cart, dishes } = result;
  panel(
    "group",
    "Group order",
    `<div id="shared-summary" aria-live="polite"></div><p>The host will confirm the order. Check your own preferences before adding food.</p>${button("My preferences", "profile", "secondary")}<p role="status" id="shared-status"></p><div id="shared-dishes">${dishes.map((d) => row(d, cart.restaurant, true)).join("")}</div>`,
  );
  session = { path, revision: -1 };
  showCart(cart);
  schedule(session);
}
