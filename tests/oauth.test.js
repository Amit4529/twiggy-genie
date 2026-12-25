import test from "node:test";
import assert from "node:assert/strict";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { launch } from "./harness.js";
import { connect, callTool } from "../src/mcp/client.js";
import { secret } from "../src/auth.js";

async function oauth(t, method = "none", scope = "twiggy.read twiggy.order") {
  const h = await launch();
  t.after(h.close);
  const serverUrl = h.base + "/mcp";
  const callback = "http://127.0.0.1:53829/callback";
  const provider = {
    redirectUrl: callback,
    clientMetadata: {
      client_name: "SDK demo",
      token_endpoint_auth_method: method,
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    clientInformation() {
      return this.client;
    },
    saveClientInformation(value) {
      this.client = value;
    },
    tokens() {
      return this.saved;
    },
    saveTokens(value) {
      this.saved = value;
    },
    redirectToAuthorization(url) {
      this.url = url;
    },
    saveCodeVerifier(value) {
      this.verifier = value;
    },
    codeVerifier() {
      return this.verifier;
    },
    state() {
      return "original-state";
    },
  };
  const unauth = await h.post("/mcp", {});
  assert.equal(unauth.status, 401);
  const metadata = unauth.headers
    .get("www-authenticate")
    .match(/resource_metadata="([^"]+)"/)[1];
  assert.equal(metadata, h.base + "/.well-known/oauth-protected-resource/mcp");
  const options = { serverUrl, scope, resourceMetadataUrl: new URL(metadata) };
  assert.equal(await auth(provider, options), "REDIRECT");
  const redirect = await fetch(provider.url, { redirect: "manual" });
  assert.equal(redirect.status, 303, redirect.headers.get("location"));
  const ticket = new URL(redirect.headers.get("location")).hash.split("=")[1];
  const browser = redirect.headers.get("set-cookie").split(";")[0];
  const signup = await h.post("/api/signup", {
    email: "connect@example.org",
    password: "example-demo-123",
    profile: { city: "Pune", diet: "veg" },
  });
  const session = signup.headers.get("set-cookie").split(";")[0];
  const consent = (decision, cookie = session + "; " + browser) =>
    fetch(h.base + "/api/connections/consent", {
      method: "POST",
      headers: { cookie, origin: h.base, "content-type": "application/json" },
      body: JSON.stringify({ ticket, decision }),
    });
  const exchange = (args, path = "/token") =>
    fetch(h.base + path, {
      method: "POST",
      body: new URLSearchParams({
        client_id: provider.client.client_id,
        ...(provider.client.client_secret
          ? { client_secret: provider.client.client_secret }
          : {}),
        ...args,
      }),
    });
  return { ...h, provider, options, exchange, consent, session };
}

for (const method of ["none", "client_secret_post"])
  test(
    "Official SDK discovery, PKCE, approval, token rotation and replay protection · " +
      method,
    async (t) => {
      const { consent, session, options, provider, exchange, post, db } =
        await oauth(t, method);
      assert.equal((await consent("order", session)).status, 409);
      assert.equal((await consent("order")).status, 409);
      const info = await (await consent()).json();
      assert.equal(info.mayOrder, true);
      const callback = new URL(
        (await (await consent("order")).json()).redirect,
      );
      assert.equal(callback.searchParams.get("state"), "original-state");
      assert.equal(
        callback.searchParams.get("iss"),
        new URL(options.serverUrl).origin + "/",
      );
      assert.equal((await consent("order")).status, 409);
      const code = callback.searchParams.get("code");
      const args = {
        grant_type: "authorization_code",
        code,
        code_verifier: provider.verifier,
        redirect_uri: provider.redirectUrl,
      };
      assert.equal(
        (await exchange({ ...args, code_verifier: secret() })).status,
        400,
      );
      assert.equal(
        (
          await exchange({
            ...args,
            redirect_uri: provider.redirectUrl + "/bad",
          })
        ).status,
        400,
      );
      assert.equal(
        (await exchange({ ...args, resource: "https://invalid.example/mcp" }))
          .status,
        400,
      );
      if (method !== "none") {
        assert.equal(
          (await exchange({ ...args, client_secret: "wrong" })).status,
          400,
        );
        assert.ok(
          !(
            await db.get("SELECT metadata FROM oauth_clients")
          ).metadata.includes(provider.client.client_secret),
        );
      }
      assert.equal(
        await auth(provider, { ...options, authorizationCode: code }),
        "AUTHORIZED",
      );
      assert.equal((await exchange(args)).status, 400);
      const { access_token, refresh_token } = provider.saved;
      const client = await connect(options.serverUrl, access_token);
      try {
        const { tools } = await client.listTools();
        assert.deepEqual(
          tools.find((x) => x.name === "place_order")._meta.securitySchemes,
          [{ type: "oauth2", scopes: ["twiggy.order"] }],
        );
        assert.equal(
          (await callTool(client, "add_to_cart", { dish_id: "D0558" })).total,
          100,
        );
        const receipt = await callTool(client, "preview_order");
        assert.equal(receipt.approval_url, undefined);
        const fields = tools.find((t) => t.name === "place_order").inputSchema
          .properties;
        assert.ok(fields.user_confirmation && fields.confirmed_total);
        const placed = await callTool(client, "place_order", {
          confirmation_id: receipt.confirmation_id,
          confirmed_total: receipt.total,
          user_confirmation: "confirm",
        });
        assert.equal(placed.status, "PLACED");
      } finally {
        await client.close();
      }
      const rotate = { grant_type: "refresh_token", refresh_token };
      const next = await (await exchange(rotate)).json();
      assert.ok(next.refresh_token && next.refresh_token !== refresh_token);
      assert.equal((await post("/mcp", {}, access_token)).status, 401);
      assert.equal((await exchange(rotate)).status, 400);
      assert.equal((await post("/mcp", {}, next.access_token)).status, 401);
      assert.equal(
        (await exchange({ ...rotate, refresh_token: next.refresh_token }))
          .status,
        400,
      );
    },
  );

test("Untrusted callback registration, incorrect target, scope escalation and denied consent", async (t) => {
  const { post, consent, provider } = await oauth(t, "none", "twiggy.read");
  for (const uri of [
    "https://unknown.example/callback",
    "http://localhost.evil.example:8888/test",
    "https://claude.ai/api/mcp/auth_callback#bad",
    "http://localhost:7890/cb?next=evil",
  ])
    assert.equal(
      (await post("/register", { redirect_uris: [uri] })).status,
      400,
    );
  const u = new URL(provider.url);
  u.searchParams.set("resource", "https://other.invalid/mcp");
  const err = await fetch(u, { redirect: "manual" });
  assert.match(err.headers.get("location"), /invalid_target/);
  u.searchParams.set("redirect_uri", "https://unknown.example/");
  assert.equal((await fetch(u, { redirect: "manual" })).status, 400);
  assert.equal((await (await consent()).json()).mayOrder, false);
  assert.equal((await consent("order")).status, 403);
  const denied = new URL((await (await consent("deny")).json()).redirect);
  assert.equal(denied.searchParams.get("error"), "access_denied");
  assert.ok(!denied.searchParams.has("code"));
});

test("Member can narrow access and client revocation retires refresh credentials", async (t) => {
  const { post, consent, provider, options, exchange } = await oauth(t);
  await consent();
  const code = new URL(
    (await (await consent("read")).json()).redirect,
  ).searchParams.get("code");
  await auth(provider, { ...options, authorizationCode: code });
  const { access_token, refresh_token, scope } = provider.saved;
  assert.equal(scope, "twiggy.read");
  const renewable = { grant_type: "refresh_token", refresh_token };
  assert.equal(
    (await exchange({ ...renewable, scope: "twiggy.read twiggy.order" }))
      .status,
    400,
  );
  assert.equal(
    (await exchange({ token: refresh_token }, "/revoke")).status,
    200,
  );
  assert.equal((await post("/mcp", {}, access_token)).status, 401);
  assert.equal((await exchange(renewable)).status, 400);
});
