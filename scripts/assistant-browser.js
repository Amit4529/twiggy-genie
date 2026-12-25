import assert from "node:assert/strict";
import { chromium } from "playwright";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { launch } from "../tests/harness.js";
import { connect, callTool } from "../src/mcp/client.js";
import { chat } from "../src/http/chat.js";

const h = await launch(chat);
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
const clients = [],
  errors = [];
const credentials = {
  email: "assistant-test@example.org",
  password: "example-only-123",
};
const page = async (width) => {
  const p = await browser.newPage({ viewport: { width, height: 820 } });
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(10000);
  return p;
};
const fit = async (p) =>
  assert.equal(
    await p
      .locator(".body")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    true,
  );
const snap = async (p, name) => {
  if (process.env.SAVE_SCREENS === "1")
    await p.screenshot({
      path: ".local/assistant-" + name + ".png",
      animations: "disabled",
    });
};
const login = async (p) => {
  await p.fill("#auth-form input[name=email]", credentials.email);
  await p.fill("#auth-form input[name=password]", credentials.password);
  await p.click("#auth-form .primary");
};
const connectWith = async (token) => {
  const c = await connect(h.base + "/mcp", token);
  clients.push(c);
  return (name, args) => callTool(c, name, args);
};
try {
  assert.equal(
    (
      await h.post("/api/signup", {
        ...credentials,
        profile: { city: "Pune", diet: "veg", budget: 4000 },
      })
    ).status,
    200,
  );
  const phone = await page(360);
  await phone.goto(h.base);
  await phone.click("#avatar");
  await login(phone);
  await phone.click("#avatar[data-action=profile]");
  await phone.click("[data-action=assistants]");
  await fit(phone);
  await snap(phone, "mobile");
  await phone.click("[data-action=checkEndpoint]");
  await phone
    .locator("#probe")
    .getByText(/OAuth discovery/)
    .waitFor();
  for (const name of ["ChatGPT", "Claude", "Cursor", "Other MCP client"]) {
    await phone
      .locator("[data-action=setupClient]")
      .filter({ hasText: name })
      .click();
    await fit(phone);
    if (name === "Other MCP client") break;
    await phone.click("[data-action=assistants]");
  }
  await phone.selectOption("#token-form select[name=permission]", "order");
  await phone.click("#token-form .primary");
  const token = await phone.inputValue("#new-credential input");
  await phone.click("[data-action=testToken]");
  await phone
    .locator("#probe")
    .getByText(/10 tools available/)
    .waitFor();
  await fit(phone);
  await phone.click("[data-action=assistants]");
  await phone.click(".top [data-action=close]");
  assert.equal(await phone.locator("#new-credential").count(), 0);
  const call = await connectWith(token);
  await call("add_to_cart", { dish_id: "D0558", quantity: 2 });
  const preview = await call("preview_order");
  await phone.click("#assistant-alert button");
  await phone.getByText("Approve · ₹200").waitFor();
  await fit(phone);
  await snap(phone, "review");
  await phone.click("[data-action=approveReview]");
  await phone.getByText("Approval sent").waitFor();
  assert.equal((await call("list_orders")).orders.length, 0);
  assert.equal(
    (await call("place_order", { confirmation_id: preview.confirmation_id }))
      .status,
    "PLACED",
  );
  await phone.click("[data-action=assistants]");
  await phone.getByText(/Other MCP client · place order/).waitFor();
  await phone.click("[data-action=revokeLink]");
  await phone.click("[data-action=confirmRevoke]");
  await phone.getByText(/No apps connected/).waitFor();
  assert.equal((await h.post("/mcp", {}, token)).status, 401);
  const desktop = await page(1366);
  const redirectUrl = "http://127.0.0.1:54789/callback";
  let callback;
  await desktop.route(redirectUrl + "**", async (route) => {
    callback = new URL(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<h1>Returned to the client</h1>",
    });
  });
  const provider = {
    redirectUrl,
    clientMetadata: {
      client_name: "Local SDK",
      token_endpoint_auth_method: "none",
      redirect_uris: [redirectUrl],
    },
    clientInformation() {
      return this.client;
    },
    saveClientInformation(x) {
      this.client = x;
    },
    tokens() {
      return this.saved;
    },
    saveTokens(x) {
      this.saved = x;
    },
    redirectToAuthorization(url) {
      this.url = url;
    },
    saveCodeVerifier(x) {
      this.verifier = x;
    },
    codeVerifier() {
      return this.verifier;
    },
    state() {
      return "desktop-test";
    },
  };
  const options = {
    serverUrl: h.base + "/mcp",
    scope: "twiggy.read twiggy.order",
  };
  assert.equal(await auth(provider, options), "REDIRECT");
  await desktop.goto(provider.url.href);
  await login(desktop);
  await desktop.locator("#consent-form").waitFor();
  await fit(desktop);
  await snap(desktop, "consent");
  await desktop.click("#consent-form .primary");
  await desktop.getByText("Returned to the client").waitFor();
  assert.equal(callback.searchParams.get("state"), "desktop-test");
  assert.equal(
    await auth(provider, {
      ...options,
      authorizationCode: callback.searchParams.get("code"),
    }),
    "AUTHORIZED",
  );
  const read = await connectWith(provider.saved.access_token);
  assert.equal((await read("list_orders")).orders.length, 1);
  await assert.rejects(read("add_to_cart", { dish_id: "D0558" }));
  await desktop.goto(h.base + "/#assistants");
  await desktop
    .locator(".link-row")
    .getByText("Local SDK", { exact: true })
    .first()
    .waitFor();
  await fit(desktop);
  await snap(desktop, "linked");
  assert.deepEqual(errors, []);
  console.log(
    "Mobile setup, discovery, token, live checkout, revocation and desktop SDK OAuth with shared account history passed.",
  );
} finally {
  await Promise.all(clients.map((c) => c.close()));
  await browser.close();
  await h.close();
}
