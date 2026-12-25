import {
  $,
  state,
  esc,
  api,
  panel,
  notice,
  icon,
  button,
  beginNavigation,
  toastError,
} from "./core.js";
import { auth } from "./account.js";
import { summary } from "./checkout.js";
import "./styles/connections.css";

const date = (ms) =>
  new Date(ms).toLocaleString("en-IN", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const back = () => button("Back to assistants", "assistants", "secondary");
const clients = {
  ChatGPT: [
    "message-square",
    "In Plugins, choose Add custom MCP server. Enter the endpoint, choose OAuth and automatic registration (DCR), then connect and review the permissions here. Requires a compatible workspace.",
  ],
  Claude: [
    "sparkles",
    "Open Connectors, choose Add custom connector and enter the endpoint. Choose OAuth and automatic registration (DCR). For a personal connection you can also select API key and send it as Authorization Bearer.",
  ],
  Cursor: [
    "terminal",
    "Add the configuration below to your local mcp.json. Reload the client and authorize Twiggy. If it doesn’t support OAuth, create a personal token and configure it as a private bearer header.",
  ],
  "Other MCP client": [
    "plug",
    "Choose Streamable HTTP and paste the endpoint. Use OAuth with dynamic registration or set the Authorization header to Bearer followed by a space and your personal token.",
  ],
};
const shortcut = (label, action, value, cls = "add") =>
  `<button class="${cls}" data-action="${action}" data-value="${esc(value)}">${label}</button>`;
const access = (
  mayOrder = true,
) => `<label>Permission<select name="permission"><option value="read">Read only</option>${mayOrder ? '<option value="order">Read and order</option>' : ""}</select></label>
 <div class="access-info"><strong>Read only</strong> shows menus, cart, orders and delivery addresses.${mayOrder ? "<br><strong>Read and order</strong> also allows cart edits, placing orders with your confirmation in the assistant and cancelling eligible orders. Only grant this to a client you trust to ask before ordering." : ""}</div>`;
const field = (label, value) =>
  `<label>${label}<span class="copy-field"><input readonly spellcheck="false" autocomplete="off" value="${esc(value)}"><button type="button" class="add" data-action="copyField">Copy</button></span></label>`;
let endpoint;
const labelOf = (p) => (p === "order" ? "Read and order" : "Read only");
const eventName = (name) => name.replaceAll("_", " ");
const row = (l) => `<div class="link-row"><div><strong>${esc(l.label)}</strong>
 <small>${labelOf(l.permission)} · ${l.oauth ? "OAuth" : "Token"} · ${l.last_used ? "Last used " + date(l.last_used) : "Unused"}</small>
 ${l.permission === "order" ? `<small>${l.client_checkout ? "Confirm orders in your assistant" : "Reconnect to enable checkout in your assistant"}</small>` : ""}
 <small>Expires ${date(l.expires)}</small></div>${shortcut("Revoke", "revokeLink", l.id, "text-link")}</div>`;

export async function assistants() {
  if (!state.me.email) return auth("login");
  const current = beginNavigation();
  const data = await api("connections");
  if (!current()) return;
  endpoint = data.endpoint;
  const local = endpoint.startsWith("http:");
  const review = data.review;
  panel(
    "assistants",
    "AI assistants",
    `<div class="connections">
    ${review ? `<div class="review-callout"><strong>${esc(review.label)} · ₹${review.cart.total}</strong>${shortcut(review.approved ? "Approved · View" : "Review order", "openReview", review.ticket)}</div>` : ""}
    <div class="link-section">
    <div class="row"><h3>Connected apps</h3>${button(icon("refresh-cw") + " Refresh", "assistants", "text-link")}</div>
    ${data.links.map(row).join("") || "<p>No apps connected yet. Choose an assistant below to get started.</p>"}</div>
    <div class="link-section"><h3>Connect an assistant</h3>
    ${Object.entries(clients)
      .map(
        ([name, [glyph]]) =>
          `<button class="client-option" data-action="setupClient" data-value="${name}"><span>${icon(glyph)}</span>${name}${icon("chevron-right")}</button>`,
      )
      .join("")}</div>
    <div class="link-section stack">${field("MCP endpoint", endpoint)}
    <div class="access-info">${local ? "Local server · Cloud assistants need a public HTTPS endpoint. You can test here with a local client." : "Use this HTTPS endpoint with Streamable HTTP."}</div>
    ${button("Check endpoint", "checkEndpoint", "secondary")}<div role="status" id="probe"></div></div>
    <div class="link-section"><h3>Recent activity</h3>
    ${data.events.map((e) => `<div class="link-row"><div>${esc(e.label)} · ${esc(eventName(e.action))}${e.outcome === "blocked" ? " · Blocked" : ""}</div><small>${date(e.occurred)}</small></div>`).join("") || "<p>Activity from connected apps will appear here.</p>"}</div>
  </div>`,
    button("Back to account", "profile", "secondary"),
  );
}

function setupClient(b) {
  const name = b.dataset.value;
  const cloud = ["Claude", "ChatGPT"].includes(name);
  const blocked = cloud && endpoint.startsWith("http:");
  panel(
    "assistant-setup",
    esc(name),
    `<div class="connections stack">
    ${blocked ? '<div class="access-info">This server is local. Deploy over HTTPS before connecting this cloud assistant.</div>' : ""}
    ${field("Streamable HTTP endpoint", endpoint)}
    <div>${clients[name][1]}</div>
    ${name === "Cursor" ? `<pre>${esc(JSON.stringify({ mcpServers: { twiggy: { url: endpoint } } }, null, 2))}</pre>` : ""}
    <p>Only authorize an app you recognize. You can withdraw access from your account at any time.</p>
    ${
      name === "ChatGPT" || blocked
        ? ""
        : `<form class="stack" id="token-form"><h3>Personal token</h3>
    <label>Connection name<input name="label" value="${esc(name)}" required maxlength="60"></label>
    ${access()}<label>Expires in<select name="days"><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select></label>
    <button class="primary">Create token</button></form>`
    }
    ${back()}</div>`,
  );
}

async function checkEndpoint() {
  const out = $("#probe");
  out.textContent = "Checking discovery and authentication…";
  try {
    const send = (url, method = "GET") =>
      fetch(url, {
        method,
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
    const challenge = await send("/mcp", "POST");
    const meta = await (
      await send("/.well-known/oauth-protected-resource/mcp")
    ).json();
    const authServer = await (
      await send("/.well-known/oauth-authorization-server")
    ).json();
    if (
      challenge.status !== 401 ||
      !challenge.headers
        .get("www-authenticate")
        ?.includes("resource_metadata") ||
      meta.resource !== endpoint ||
      !meta.authorization_servers.includes(authServer.issuer) ||
      !authServer.code_challenge_methods_supported.includes("S256")
    )
      throw new Error();
    out.textContent =
      "This browser reached MCP. Authentication is required and OAuth discovery is available.";
  } catch {
    out.textContent =
      "Unable to verify MCP. Check the server URL and OAuth discovery routes.";
  }
}

async function testToken() {
  const token = $("#new-credential input").value;
  const out = $("#probe");
  out.textContent = "Listing enabled tools…";
  try {
    async function rpc(method, params, id) {
      const response = await fetch("/mcp", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", method, id, params }),
      });
      if (!response.ok) throw new Error();
      if (id) return (await response.json()).result;
    }
    await rpc(
      "initialize",
      {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "Twiggy connection check", version: "1.0" },
      },
      1,
    );
    await rpc("notifications/initialized", {});
    const { tools } = await rpc("tools/list", {}, 2);
    out.textContent =
      tools.length +
      " tools available · " +
      tools.map((t) => eventName(t.name)).join(", ");
  } catch {
    out.textContent =
      "Connection failed. Check access and expiry, then try again.";
  }
}

async function consent(ticket) {
  const current = beginNavigation();
  const data = await api("connections/consent", { ticket });
  if (!current()) return;
  panel(
    "consent",
    "Connect to Twiggy?",
    `<form id="consent-form" class="connections stack" data-ticket="${esc(ticket)}">
 <h3>${esc(data.label)}</h3>
 <div>Using ${esc(state.me.email)} for up to 30 days. This name is supplied by the app. Check the return address before allowing access.</div>
 <code>${esc(data.callback)}</code>${access(data.mayOrder)}
 <button class="primary">Allow access</button><button type="button" class="secondary" data-action="denyConsent">Deny</button>
 </form>`,
  );
}
async function decide(form, decision) {
  const { redirect } = await api("connections/consent", {
    ticket: form.dataset.ticket,
    decision,
  });
  if (form.isConnected && state.view === "consent") location.replace(redirect);
}

export async function submitConnection(form, values) {
  if (form.dataset.pending) return;
  form.dataset.pending = "true";
  const submit = form.querySelector(".primary");
  submit.disabled = true;
  try {
    if (form.id === "consent-form")
      return await decide(form, values.permission);
    const result = await api("connections", {
      ...values,
      days: Number(values.days),
    });
    if (state.view !== "assistant-setup" || !form.isConnected) {
      await api("connections/" + result.id, {}, "DELETE");
      return;
    }
    panel(
      "credential",
      "Your personal token",
      `<div class="connections stack" id="new-credential">
    <div><strong>${esc(values.label)}</strong> · ${labelOf(values.permission)}<br>Expires ${date(result.expires)}</div>
    <div class="access-info">Copy this once. Keep it private and out of chat, screenshots and repositories.</div>
    ${field("Personal access token", result.token)}
    <p>Use this value in your client’s secret field. If configuring the header manually, use Authorization with Bearer, a space, then the token.</p>
    ${button("Test token", "testToken", "secondary")}<div id="probe" role="status"></div></div>`,
      button("Done", "assistants"),
    );
  } finally {
    delete form.dataset.pending;
    submit.disabled = false;
  }
}

async function openReview(ticket) {
  const current = beginNavigation();
  const { review } = await api("connections");
  if (!current()) return;
  if (!review || review.ticket !== ticket)
    return panel(
      "link-status",
      "Request unavailable",
      "<p>This review expired, changed or belongs to another account. Ask the assistant to preview again.</p>",
      back(),
    );
  const title = review.repeated
    ? "Confirm high-value order"
    : "Review assistant order";
  panel(
    "assistant-review",
    title,
    `<div class="connections">
 <p>Requested by <strong>${esc(review.label)}</strong> · Expires ${date(review.expires)}</p>
 ${summary(review.cart)}
 <p>${review.approved ? "Approved. Return to your assistant to finish placing the order." : review.repeated ? "This total exceeds ₹2,000. Approve a second time to let your assistant finish checkout." : "Approval lets this assistant place exactly this order. You must also confirm in your assistant."}</p></div>`,
    review.approved
      ? back()
      : shortcut(
          (review.repeated ? "Approve again · ₹" : "Approve · ₹") +
            review.cart.total,
          "approveReview",
          ticket,
          "primary",
        ) + shortcut("Decline", "declineReview", ticket, "secondary"),
  );
}
async function reviewDecision(b, approve) {
  const current = beginNavigation();
  const ticket = b.dataset.value;
  await api("connections/review", { ticket, approve });
  if (!current()) return;
  showReview(null);
  panel(
    "link-status",
    approve ? "Approval sent" : "Order declined",
    approve
      ? "<p>Return to your assistant and confirm this preview. No order has been placed yet.</p>"
      : "<p>This preview can no longer be used. Your cart is unchanged.</p>",
    back(),
  );
}
export function showReview(ticket) {
  const el = $("#assistant-alert");
  el.hidden = !ticket;
  el.innerHTML = ticket
    ? shortcut(
        icon("shopping-bag") +
          " An assistant requested checkout · Review order",
        "openReview",
        ticket,
        "add",
      )
    : "";
}
export async function assistantRoute() {
  const m = location.hash.match(/^#(authorize|review)=([\w-]{1,80})$/);
  if (!m && location.hash !== "#assistants") return false;
  if (!state.me.email) {
    auth("login");
    return true;
  }
  try {
    if (!m) await assistants();
    else if (m[1] === "review") await openReview(m[2]);
    else await consent(m[2]);
  } catch (error) {
    panel(
      "link-status",
      "Couldn’t open this request",
      "<p>" + esc(error.message) + "</p>",
      back(),
    );
  }
  return true;
}
document.addEventListener("twiggy:view", ({ detail }) => {
  if (detail.previous === "credential") $("#new-credential")?.remove();
  if (
    ["consent", "assistant-review", "assistants", "login", "signup"].includes(
      detail.previous,
    ) &&
    !["login", "signup"].includes(detail.view) &&
    /^#(authorize=|review=|assistants$)/.test(location.hash)
  )
    history.replaceState(null, "", location.pathname + location.search);
});
export const connectionActions = {
  assistants,
  setupClient,
  checkEndpoint,
  testToken,
  copyField: async (b) => {
    const input = b.previousElementSibling;
    try {
      await navigator.clipboard.writeText(input.value);
      notice("Copied");
    } catch {
      input.select();
      notice("Copy the selected text.");
    }
  },
  revokeLink: (b) => {
    b.closest(".link-row").innerHTML =
      `<div>Revoke this app’s access?</div>${shortcut("Revoke now", "confirmRevoke", b.dataset.value)}${button("Keep", "assistants", "text-link")}`;
  },
  confirmRevoke: async (b) => {
    await api("connections/" + b.dataset.value, {}, "DELETE");
    if (state.view === "assistants") await assistants();
  },
  denyConsent: () => decide($("#consent-form"), "deny"),
  openReview: (b) => openReview(b.dataset.value),
  approveReview: (b) => reviewDecision(b, true),
  declineReview: (b) => reviewDecision(b, false),
};
