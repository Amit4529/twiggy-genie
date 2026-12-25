import { discover } from "./discovery.js";
import {
  state,
  $,
  icon,
  panel,
  button,
  notice,
  jsonHeaders,
  api,
} from "./core.js";
import { sync } from "./checkout.js";
import { speak, stopListening } from "./voice.js";
import { renderMessages } from "./Messages.tsx";
export async function olderMessages() {
  const first = state.chat[0];
  if (!first?.before || state.busy) return;
  const page = await api("conversation?before=" + first.before);
  if (state.chat[0] !== first) return;
  delete first.before;
  state.chat.unshift(...page);
  if (state.view === "chat") {
    const body = $(".body");
    const offset = body.scrollHeight - body.scrollTop;
    chat();
    $(".body").scrollTop = $(".body").scrollHeight - offset;
  }
}
export function chat() {
  const draft = $("#chat-form input")?.value ?? "";
  panel(
    "chat",
    icon("genie") + " Genie",
    `<div class="history-label">${state.chat[0]?.before ? button("Earlier messages", "olderMessages", "text-link") : icon("history") + (state.me.email ? " Recent messages" : " Guest chat")} ${button("Clear history", "clearHistory", "text-link")}</div><div class="messages" role="log" aria-label="Conversation with Genie" aria-live="polite"></div>`,
    `<div class="row">${button("Cart · ₹" + state.cart.total, "cart", "text-link")}${button(icon(state.sound ? "volume-2" : "volume-x") + (state.sound ? " Audio on" : " Read aloud"), "sound", "text-link")}</div><form class="ask" id="chat-form"><input aria-label="Message Genie" name="text" maxlength="1000" autocomplete="off" placeholder="Tell me what you’d like…" required><button type="button" data-action="mic" aria-label="Order by voice">${icon("mic")}</button><button aria-label="Send">${icon("arrow-up")}</button></form>`,
  );
  $("#chat-form input").value = draft;
  for (const b of document.querySelectorAll("#chat-form button"))
    b.disabled = state.busy;
  paint(true);
  if (!state.busy) $("#chat-form input").focus();
}
export function paint(forceScroll = false) {
  if (state.view !== "chat") return;
  const link = $('.foot [data-action="cart"]');
  if (link) link.textContent = "Cart · ₹" + state.cart.total;
  const body = $(".body");
  const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 60;
  renderMessages($(".messages"), {
    messages: state.chat,
    busy: state.busy,
    total: state.cart.total,
    revision: state.cart.revision,
    city: state.me.profile.city,
    budget: state.me.profile.budget,
  });
  if (forceScroll || atEnd) body.scrollTop = body.scrollHeight;
}
window.addEventListener("resize", () => {
  if (state.view === "chat")
    requestAnimationFrame(() => {
      const body = $(".body");
      if (body && state.view === "chat") body.scrollTop = body.scrollHeight;
    });
});
// Tabs share a cart but each user must respond to the question visible in
// this tab. A reload starts a new conversation with read-only history.
const conversationId = globalThis.crypto?.randomUUID?.();
// Closing the drawer retires the current question, even during a stream.
document.addEventListener("twiggy:view", ({ detail }) => {
  if (detail.previous !== "chat") return;
  const last = state.chat.findLast((m) => !m.status);
  if (last && !last.options?.length) last.retired = true;
});
function visibleReview() {
  if (state.view !== "chat" || document.hidden) return null;
  const action = $(
    '#panel[open] :is([data-ask=yes],[data-ask="replace cart"],[data-ask^="Confirm budget "])',
  );
  if (!action) return null;
  const bounds = action.getBoundingClientRect();
  const viewport = $(".body").getBoundingClientRect();
  if (
    !bounds.height ||
    bounds.bottom <= viewport.top ||
    bounds.top >= viewport.bottom
  )
    return null;
  const last = state.chat.findLast((m) => !m.status);
  return !last?.retired &&
    (last?.preview?.revision ?? last?.revision) === state.cart.revision
    ? (last.reviewId ?? null)
    : null;
}
export async function send(text) {
  if (state.busy || !text.trim()) return;
  const reviewId = visibleReview();
  stopListening();
  state.busy = true;
  const current = { text: "", tools: [] };
  state.chat.push({ user: true, text }, current);
  try {
    chat();
    const res = await fetch("/api/chat", {
      method: "POST",
      signal: AbortSignal.timeout(45000),
      headers: jsonHeaders(),
      body: JSON.stringify({ text, conversationId, reviewId }),
    });
    if (!res.ok) throw Error((await res.json()).message);
    let buffer = "";
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const rows = (buffer + value).split("\n");
      buffer = rows.pop();
      for (const line of rows) {
        const ev = JSON.parse(line);
        if (ev.thinking) current.thinking = true;
        if (ev.tool) current.tools.push(ev.tool);
        if (ev.delta) current.text += ev.delta;
        if (ev.result) Object.assign(current, ev.result);
      }
      paint();
    }
    if (current.kind === "budget_updated") {
      state.me.profile.budget = current.budget;
      state.me.profileVersion = current.profileVersion;
      state.me.sharing = false;
      const spicy = document.querySelector(
        '.ideas [data-ask^="Suggest something spicy"]',
      );
      if (spicy) {
        const cap = Math.min(300, current.budget);
        spicy.dataset.ask = "Suggest something spicy up to " + cap;
        spicy.textContent = "Spicy up to ₹" + cap;
      }
      void discover().catch((e) => notice(e.message));
    }
    if (!current.kind)
      throw Error(
        "Connection interrupted. Check your cart or orders before retrying.",
      );
    if (state.view === "chat" && !current.retired && !document.hidden)
      speak(current.text);
  } catch (e) {
    current.text =
      e.name === "TimeoutError" ||
      e instanceof SyntaxError ||
      e instanceof TypeError
        ? "Genie lost the connection. Check your cart and orders before retrying."
        : e.message;
    notice(current.text);
  } finally {
    state.busy = false;
    try {
      await sync();
    } finally {
      if (state.view === "chat") {
        for (const button of document.querySelectorAll("#chat-form button"))
          button.disabled = state.busy;
        paint();
        if (!state.busy && document.activeElement === $("#panel"))
          $("#chat-form input").focus({ preventScroll: true });
      }
    }
  }
}
