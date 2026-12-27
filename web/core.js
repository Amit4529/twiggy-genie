import { unmountMessages } from "./Messages.tsx";
export const $ = (s) => document.querySelector(s);
export const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export const icon = (name) =>
  name === "genie"
    ? '<span class="genie-mark" aria-hidden="true"></span>'
    : `<i class="icon-${name}" aria-hidden="true"></i>`;
export const state = {
  cart: { items: [], total: 0 },
  filters: {},
  view: "",
  chat: [],
  busy: false,
  options: {},
  orders: [],
};
export function jsonHeaders() {
  return {
    "content-type": "application/json",
    ...(state.me?.sessionKey && { "X-Twiggy-Session": state.me.sessionKey }),
  };
}
export async function api(path, body, method = body ? "POST" : "GET", signal) {
  // Only retry catalogue and startup reads. A lost response to a write
  // (including session creation or checkout) is never permission to repeat it.
  const canRetry =
    !signal &&
    ((method === "GET" &&
      !state.ready &&
      ["options", "me", "favorites", "conversation"].includes(path)) ||
      (method === "POST" &&
        (path === "tools/search_restaurants" ||
          (!state.ready && path === "tools/view_cart"))));
  try {
    return await request(path, body, method, signal);
  } catch (error) {
    if (
      !canRetry ||
      !(
        error instanceof TypeError ||
        error.name === "TimeoutError" ||
        [502, 503, 504].includes(error.status)
      )
    )
      throw error;
    await new Promise((resolve) => setTimeout(resolve, 450));
    return request(path, body, method);
  }
}
async function request(path, body, method, signal) {
  const res = await fetch("/api/" + path, {
    method,
    signal: signal ?? AbortSignal.timeout(20000),
    headers: jsonHeaders(),
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (data?.code === "SESSION_CHANGED") location.reload();
  if (!res.ok || data == null)
    throw Object.assign(
      new Error(data?.message ?? "Service unavailable. Please try again."),
      {
        status: res.ok ? 502 : res.status,
        code: data?.code,
      },
    );
  return data;
}
export const tool = (name, body = {}) => api("tools/" + name, body);
let timer;
export function notice(text) {
  let el = $("#toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.setAttribute("role", "status");
  }
  ($("#panel").open ? $("#panel") : document.body).append(el);
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove("show"), 4200);
}
// Async panels share a single destination. A new intent supersedes earlier loads.
let navigation = 0;
export function beginNavigation() {
  const intent = ++navigation;
  return () => intent === navigation;
}
function changeView(view) {
  if (state.view === view) return;
  navigation++;
  const previous = state.view;
  state.view = view;
  document.dispatchEvent(
    new CustomEvent("twiggy:view", { detail: { previous, view } }),
  );
}
export function panel(view, title, html, foot = "") {
  const el = $("#panel");
  const y = state.view === view ? ($(".body")?.scrollTop ?? 0) : 0;
  unmountMessages();
  changeView(view);
  el.innerHTML = `<div class="top"><h2 id="panel-title">${title}</h2><button aria-label="Close" data-action="close" class="round">${icon("x")}</button></div><div class="body">${html}</div>${foot ? '<div class="foot">' + foot + "</div>" : ""}`;
  if (!el.open) el.showModal();
  $(".body").scrollTop = y;
}
export function close() {
  changeView("");
  $("#panel").close();
}
export function button(label, action, cls = "primary") {
  return `<button class="${cls}" data-action="${action}">${label}</button>`;
}
export function toastError(error) {
  notice(error.message);
}
