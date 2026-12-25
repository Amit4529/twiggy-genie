import { state, notice } from "./core.js";
import { sync, orders, renderCart } from "./checkout.js";
import { updateMenuCart } from "./menu.js";
import { personal } from "./personal.js";
import { paint } from "./chat.js";
import { showReview } from "./connections.js";
export function live() {
  const updates = new EventSource("/api/events");
  let prior;
  let refreshing = false;
  updates.onmessage = async (e) => {
    if (refreshing) return;
    refreshing = true;
    try {
      const next = JSON.parse(e.data);
      if (next.sessionKey && next.sessionKey !== state.me.sessionKey)
        return location.reload();
      if (next.review !== prior?.review) {
        showReview(next.review);
        if (next.review && prior)
          notice(
            "An assistant requested checkout. Review it in AI assistants.",
          );
      }
      if (
        next.profileVersion &&
        next.profileVersion !== state.me.profileVersion
      ) {
        while (state.busy)
          await new Promise((resolve) => setTimeout(resolve, 100));
        if (next.profileVersion === state.me.profileVersion) return;
        location.reload();
        return;
      }
      if (next.revision !== state.cart.revision) {
        await sync();
        if (state.view === "chat") paint();
        if (state.view === "cart") renderCart();
        if (state.view === "menu") updateMenuCart();
        if (state.view === "preview" && state.preview) {
          state.preview = null;
          renderCart();
          notice("Your cart changed. Please review it again.");
        }
      }
      if (prior && JSON.stringify(prior.orders) !== JSON.stringify(next.orders))
        await personal();
      for (const order of next.orders) {
        const prev = prior?.orders.find((o) => o.order_id === order.order_id);
        if (prior && prev?.status !== order.status) {
          const text =
            "Order #" +
            order.order_id.slice(0, 8) +
            " · " +
            order.status.toLowerCase().replaceAll("_", " ");
          state.chat.push({ status: true, text });
          paint();
          if (state.view === "orders") await orders(true);
          else notice(text);
        }
      }
      prior = next;
    } catch (error) {
      notice(error.message);
    } finally {
      refreshing = false;
    }
  };
  window.addEventListener("pagehide", () => updates.close(), { once: true });
}
