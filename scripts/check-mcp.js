import assert from "node:assert/strict";
import { connect, callTool } from "../src/mcp/client.js";

// Only contact the operator-supplied server. Never accept credentials in the URL,
// send a member token, follow redirects or place an order.
const target = new URL(process.argv[2] || "http://127.0.0.1:4310/mcp");
const { origin, protocol, hostname } = target;
assert.ok(
  !target.username &&
    !target.password &&
    !target.hash &&
    !target.search &&
    ["/", "/mcp"].includes(target.pathname),
  "Pass the origin or /mcp URL without credentials, fragments or query strings.",
);
assert.ok(
  protocol === "https:" ||
    (protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(hostname)),
  "Use HTTPS for remote servers.",
);
const request = (path, body) =>
  fetch(origin + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  });
const json = async (path, body) => {
  const response = await request(path, body);
  assert.equal(
    response.status,
    200,
    path + " returned HTTP " + response.status,
  );
  return response.json();
};
const getIdentity = async () => {
  const { token } = await json("/api/eval/token", {
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  });
  if (typeof token !== "string" || !token)
    throw new Error("Missing evaluation credential.");
  return token;
};
async function check() {
  const mcp = origin + "/mcp";
  const challenge = await request("/mcp", {});
  assert.equal(challenge.status, 401);
  const path = "/.well-known/oauth-protected-resource/mcp";
  assert.ok(
    challenge.headers.get("www-authenticate")?.includes(origin + path),
    "Missing discovery challenge.",
  );
  const resource = await json(path);
  const metadata = await json("/.well-known/oauth-authorization-server");
  assert.equal(resource.resource, mcp);
  assert.ok(resource.authorization_servers.includes(metadata.issuer));
  assert.equal(metadata.issuer, origin + "/");
  for (const key of [
    "registration_endpoint",
    "authorization_endpoint",
    "token_endpoint",
    "revocation_endpoint",
  ])
    assert.equal(new URL(metadata[key]).origin, origin);
  assert.ok(metadata.code_challenge_methods_supported.includes("S256"));
  console.log(
    "Authentication challenge, resource, issuer, registration and PKCE discovery passed.",
  );
  const clients = [];
  try {
    for (let index = 0; index < 2; index++)
      clients.push(await connect(mcp, await getIdentity()));
    const [a, b] = clients;
    const { tools } = await a.listTools();
    for (const name of [
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ])
      assert.ok(
        tools.some((t) => t.name === name && t.inputSchema && t.outputSchema),
        "Missing typed tool " + name,
      );
    const menu = await callTool(a, "get_menu", { restaurant_id: "R001" });
    assert.ok(
      menu.dishes.length &&
        menu.dishes.every(
          (d) => d.veg_type === "veg" && !d.allergens.includes("peanut"),
        ),
    );
    const dish = menu.dishes.find((d) => d.price <= 500);
    assert.ok(dish, "Expected a qualifying dish at R001.");
    await callTool(a, "add_to_cart", { dish_id: dish.id });
    const preview = await callTool(a, "preview_order");
    assert.ok(
      preview.confirmation_id &&
        preview.total === dish.price &&
        preview.expires_at > Date.now(),
    );
    assert.equal((await callTool(b, "view_cart")).total, 0);
    assert.equal((await callTool(a, "list_orders")).orders.length, 0);
    console.log(
      tools.length +
        " tools discovered. Menu filters, preview and two independent test users passed. No order placed.",
    );
  } finally {
    await Promise.all(clients.map((c) => c.close()));
  }
}
await check();
