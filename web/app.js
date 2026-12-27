import {
  state,
  $,
  api,
  tool,
  notice,
  close,
  toastError,
  button,
  beginNavigation,
} from "./core.js";
import { cravings, discover } from "./discovery.js";
import { profile, auth, filters, protectProfile } from "./account.js";
import {
  sync,
  applyCart,
  renderCart,
  review,
  confirm,
  orders,
} from "./checkout.js";
import {
  updateMenuCart,
  filterMenu,
  openMenu,
  toggleMenuFilters,
} from "./menu.js";
import { chat, send, olderMessages } from "./chat.js";
import { listen } from "./voice.js";
import { invite, group } from "./group.js";
import { loadAccount, toggleSaved, personal } from "./personal.js";
import { live } from "./events.js";
import {
  assistants,
  assistantRoute,
  connectionActions,
  submitConnection,
} from "./connections.js";

function setReady(ready) {
  state.ready = ready;
  document
    .querySelectorAll("header button,.hero button,#dock button")
    .forEach((b) => (b.disabled = !ready));
  $("#hero-form").setAttribute("aria-busy", String(!ready));
}
async function boot() {
  setReady(false);
  $("#cards").textContent = "Finding kitchens near you…";
  try {
    await api("session", {});
    await loadAccount();
  } catch (error) {
    const reason =
      error.status === 401
        ? "We couldn't open your session. Allow cookies for this site and try again."
        : "We couldn’t load your account. Your draft is still here.";
    $("#cards").innerHTML =
      '<p role="alert">' +
      reason +
      "</p>" +
      button("Retry loading", "retry", "chip");
    return;
  }
  setReady(true);
  await assistantRoute();
  personal().catch(() => {
    $("#personal").innerHTML = button("Reload recent orders", "recent", "chip");
  });
  cravings();
  await discover();
  live();
  const next = history.state?.afterSave;
  if (next) {
    history.replaceState(null, "");
    if (state.me.email && next === "assistants") return assistants();
    if (!state.me.email && ["signup", "login"].includes(next))
      return auth(next);
  }
  if (location.hash.startsWith("#join=")) await group().catch(toastError);
}
let edits = Promise.resolve();
const accounts =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("twiggy-account")
    : null;
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
if (accounts) accounts.onmessage = () => location.reload();
function changed() {
  accounts?.postMessage("changed");
  location.reload();
}
function update(fn) {
  // Read the revision and quantity when this edit reaches the front of the queue.
  const next = edits.then(async () => {
    const cart = await fn();
    if (!cart) return;
    applyCart(cart);
    if (state.view === "menu") updateMenuCart();
    if (state.view === "cart") {
      const { plus, minus } = document.activeElement.dataset;
      renderCart();
      if (plus || minus)
        $(
          "#panel [data-" +
            (plus ? "plus" : "minus") +
            '="' +
            (plus || minus) +
            '"]',
        )?.focus({ preventScroll: true });
    }
  });
  edits = next.catch(() => {});
  return next;
}
const actions = {
  retry: boot,
  find: discover,
  recent: personal,
  close,
  backToProfile: () => {
    $("#unsaved").remove();
    $("#profile-form .primary").focus();
  },
  discard: () => {
    const next = $("#unsaved").dataset.next;
    $("#unsaved").remove();
    return (next === "assistants" ? assistants : actions[next])();
  },
  saveNext: () => {
    const form = $("#profile-form");
    const next = $("#unsaved").dataset.next;
    $("#unsaved").remove();
    if (form.reportValidity()) return submit(form, next);
  },
  profile,
  menuFilters: toggleMenuFilters,
  filters,
  orders,
  refreshReceipt: async () => {
    await sync();
    await orders(true);
  },
  chat,
  invite,
  confirm,
  preview: async () => {
    await edits;
    if (state.view === "cart") await review();
  },
  cart: async () => {
    const current = beginNavigation();
    await edits;
    await sync();
    if (current()) renderCart();
  },
  clear: () =>
    update(() =>
      tool("edit_cart", { mode: "clear", revision: state.cart.revision }),
    ),
  reset: () => {
    state.savedOnly = false;
    state.filters = {};
    state.sort = "rating";
    $("#search").value = "";
    close();
    return discover();
  },
  login: () => auth("login"),
  signup: () => auth("signup"),
  reveal: () => {
    const input = $("#auth-form input[name=password]");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    const button = $("[data-action=reveal]");
    button.setAttribute("aria-label", show ? "Hide password" : "Show password");
    button.innerHTML = show
      ? '<i class="icon-eye-off"></i>'
      : '<i class="icon-eye"></i>';
  },
  saved: () => {
    state.savedOnly = !state.savedOnly;
    return discover();
  },
  olderMessages,
  clearHistory: async () => {
    if (state.busy) return;
    await api("conversation", null, "DELETE");
    state.chat = [];
    chat();
  },
  logout: async () => {
    await api("logout", {});
    changed();
  },
  copy: async () => {
    try {
      await navigator.clipboard.writeText(state.link);
      notice("Invitation copied");
    } catch {
      $("#panel input[readonly]")?.select();
      notice("Copy the selected invitation link to share it.");
    }
  },
  revoke: async () => {
    await api("invites", null, "DELETE");
    state.me.sharing = false;
    renderCart();
  },
  mic: () => listen((text) => send(text).catch(toastError)),
  sound: () => {
    state.sound = !state.sound;
    if (!state.sound) window.speechSynthesis?.cancel();
    chat();
  },
};
async function click(b) {
  const d = b.dataset;
  if (!state.ready && d.action !== "retry")
    return notice("Please wait for your profile to load.");
  if (
    ["signup", "login", "close", "assistants"].includes(d.action) &&
    protectProfile(d.action)
  )
    return;
  if (Object.hasOwn(connectionActions, d.action))
    return connectionActions[d.action](b);
  if (d.action) return actions[d.action]();
  if (d.ask) return send(d.ask);
  if (d.save) {
    await toggleSaved(d.save);
    return discover();
  }
  if (d.menu) return openMenu(d.menu);
  if (d.cancel) {
    await tool("cancel_order", { order_id: d.cancel });
    return orders(true);
  }
  if (d.share) return group(d.share);
  if (d.plus)
    return update(() =>
      tool("add_to_cart", { dish_id: d.plus, revision: state.cart.revision }),
    );
  if (d.unavailable)
    return update(() =>
      tool("edit_cart", {
        mode: "remove",
        dish_id: d.unavailable,
        revision: state.cart.revision,
      }),
    );
  if (d.minus)
    return update(() => {
      const n = state.cart.items.find((i) => i.id === d.minus)?.quantity;
      if (!n) return notice("The cart changed. Check the remaining items.");
      return tool("edit_cart", {
        mode: n === 1 ? "remove" : "set",
        dish_id: d.minus,
        quantity: Math.max(1, n - 1),
        revision: state.cart.revision,
      });
    });
  if (d.filter) {
    if (Object.hasOwn(state.filters, d.filter)) delete state.filters[d.filter];
    else state.filters[d.filter] = JSON.parse(d.value);
    return discover();
  }
  if (d.category) {
    $("#search").value = d.category;
    return submitSearch();
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b && b.type === "submit" && b.form) return;
  if (b && !b.disabled) {
    if (b.dataset.plus || b.dataset.minus) b.setAttribute("aria-busy", "true");
    else b.disabled = true;
    click(b)
      .catch(async (err) => {
        if (err.code === "REVIEW" && state.view === "assistant-review") {
          await assistants().catch(toastError);
        }
        if (err.code === "CHANGED" || err.code === "CONFIRMATION") {
          try {
            await sync();
            if (b.isConnected && $("#panel").open) renderCart();
          } catch {
            return notice(
              "Couldn’t refresh the cart. Reopen it before retrying.",
            );
          }
        }
        toastError(err);
      })
      .finally(() => {
        b.disabled = false;
        b.removeAttribute("aria-busy");
      });
  }
});
function dismiss() {
  if (state.view === "profile" && $("#unsaved")) return actions.backToProfile();
  if (!protectProfile("close")) close();
}
$("#panel").addEventListener("cancel", (e) => {
  e.preventDefault();
  dismiss();
});
$("#panel").addEventListener("click", (e) => {
  if (
    e.target === $("#panel") &&
    e.clientX < $("#panel").getBoundingClientRect().left
  )
    dismiss();
});
let timer;
function submitSearch() {
  clearTimeout(timer);
  if (!state.ready)
    return notice("Still loading restaurants. Please try again in a moment.");
  return discover(true);
}
document.addEventListener("input", (e) => {
  if (e.target.id === "search" && state.ready) {
    clearTimeout(timer);
    $("#search-count").hidden = !e.target.value.trim();
    $("#search-count").textContent = "Searching…";
    timer = setTimeout(() => discover().catch(toastError), 160);
  }
  if (e.target.id === "menu-search") {
    state.menuQuery = e.target.value;
    filterMenu();
  }
  if (e.target.name === "city") {
    const f = e.target.form.elements;
    const city = e.target.value;
    const previous = state.me.profile;
    const returning = city === previous.city;
    const coords = state.options.cities[city];
    f.address.value = returning ? previous.address : city + " centre";
    f.lat.value = returning ? previous.lat : coords[0];
    f.lng.value = returning ? previous.lng : coords[1];
    $("#city-note").textContent =
      !returning && state.cart.items.length
        ? `Your ${previous.city} cart will be saved. ${city} opens with its own cart.`
        : "Each city has its own cart. We’ll recheck items when you return.";
  }
});
async function submit(form, next) {
  if (form.id === "search-form") return submitSearch();
  const data = new FormData(form),
    values = Object.fromEntries(data);
  if (["token-form", "consent-form"].includes(form.id))
    return submitConnection(form, values);
  if (form.id === "hero-form" || form.id === "chat-form") {
    if (!state.ready) return notice("Please wait for your profile to load.");
    if (state.busy) return notice("Genie is finishing your previous message.");
    form.reset();
    return values.text?.trim() ? send(values.text) : chat();
  }
  if (form.id === "profile-form") {
    values.allergens = data.getAll("allergens");
    for (const k of ["budget", "lat", "lng"]) values[k] = Number(values[k]);
    if (form.dataset.pending) return;
    form.dataset.pending = "true";
    const submitButton = form.querySelector(".primary");
    submitButton.disabled = true;
    try {
      await api("me", values, "PUT");
      if (next && next !== "close")
        history.replaceState({ afterSave: next }, "");
      changed();
    } finally {
      delete form.dataset.pending;
      submitButton.disabled = false;
    }
  }
  if (form.id === "auth-form") {
    if (form.dataset.pending) return;
    if (state.view === "signup") {
      values.profile = state.me.profile;
      values.keepGuest = data.has("keepGuest");
    }
    const error = form.querySelector("#auth-error");
    const submitButton = form.querySelector(".primary");
    form.dataset.pending = "true";
    submitButton.disabled = true;
    error.textContent = "";
    try {
      await api(state.view, values);
      changed();
    } catch (e) {
      error.textContent = e.message;
      delete form.dataset.pending;
      submitButton.disabled = false;
    }
  }
  if (form.id === "filters-form") {
    state.sort = values.sort;
    delete values.sort;
    state.filters = state.filters.veg ? { veg: true } : {};
    for (const [k, v] of Object.entries(values))
      if (v) state.filters[k] = k === "cuisine" ? v : Number(v);
    close();
    await discover();
  }
}
document.addEventListener("submit", (e) => {
  e.preventDefault();
  submit(e.target).catch(toastError);
});
window.addEventListener("hashchange", () => {
  if (state.ready && location.hash.startsWith("#join="))
    group().catch(toastError);
  else if (state.view === "group") close();
  else if (state.ready) assistantRoute().catch(toastError);
});
boot().catch((e) => {
  $("#cards").textContent = e.message;
  toastError(e);
});
