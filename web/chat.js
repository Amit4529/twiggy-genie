import { discover } from "./discovery.js";
import { state, $, icon, panel, button, notice } from "./core.js";
import { sync } from "./checkout.js";
import { speak, stopListening } from "./voice.js";
import { renderMessages } from "./Messages.tsx";
function engine() {
  if (state.ai?.unavailable)
    return '<span class="engine">Status unavailable</span>';
  return state.ai?.configured
    ? '<span class="engine model" title="Natural language requests can use Groq. Cart and checkout are checked locally.">Groq enabled</span>'
    : '<span class="engine" title="No Groq key configured">Local mode</span>';
}
export function chat() {
  const draft = $("#chat-form input")?.value ?? "";
  panel(
    "chat",
    icon("sparkles") + " Genie " + engine(),
    `${state.me.email ? `<div class="history-label">${icon("history")} Recent messages ${button("Clear history", "clearHistory", "text-link")}</div>` : ""}<div class="messages" role="log" aria-label="Conversation with Genie" aria-live="polite"></div>`,
    `<div class="row">${button("Cart · ₹" + state.cart.total, "cart", "text-link")}${button(icon(state.sound ? "volume-2" : "volume-x") + (state.sound ? " Audio on" : " Read aloud"), "sound", "text-link")}</div><form class="ask" id="chat-form"><input aria-label="Message Genie" name="text" maxlength="1000" autocomplete="off" placeholder="Tell me what you’d like…" required><button type="button" data-action="mic" aria-label="Order by voice">${icon("mic")}</button><button aria-label="Send">${icon("arrow-up")}</button></form>`,
  );
  $("#chat-form input").value = draft;
  for (const b of document.querySelectorAll("#chat-form button"))
    b.disabled = state.busy;
  paint();
  if (!state.busy) $("#chat-form input").focus();
}
export function paint() {
  if (state.view !== "chat") return;
  const link = $('.foot [data-action="cart"]');
  if (link) link.textContent = "Cart · ₹" + state.cart.total;
  renderMessages($(".messages"), {
    messages: state.chat,
    busy: state.busy,
    total: state.cart.total,
    revision: state.cart.revision,
    configured: !!state.ai?.configured,
    city: state.me.profile.city,
    budget: state.me.profile.budget,
  });
  $(".body").scrollTop = $(".body").scrollHeight;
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
  if (last) last.retired = true;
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
      headers: { "Content-Type": "application/json" },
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
        if (ev.thinking) {
          current.thinking = true;
          state.ai = { configured: true };
        }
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
      if (state.view === "chat") chat();
    }
  }
}
