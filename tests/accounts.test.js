import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./harness.js";
import { identify, digest } from "../src/auth.js";
test("Sign up, reject duplicate and wrong password, log in and revoke session", async (t) => {
  const h = await launch();
  t.after(h.close);
  const credentials = {
    email: "test@example.org",
    password: "example-only-123",
  };
  const input = {
    ...credentials,
    profile: {
      city: "Pune",
      diet: "eggetarian",
      budget: 700,
      allergens: ["tree nuts", "peanuts"],
    },
  };
  const res = await h.post("/api/signup", input);
  assert.equal(res.status, 200);
  const cookie = res.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  assert.equal((await h.post("/api/signup", input)).status, 409);
  assert.equal(
    (
      await h.post("/api/login", {
        ...credentials,
        password: "incorrect-password",
      })
    ).status,
    401,
  );
  const session = await h.post("/api/login", credentials);
  const headers = { cookie: session.headers.get("set-cookie").split(";")[0] };
  const me = await (await fetch(h.base + "/api/me", { headers })).json();
  assert.deepEqual(me.profile.allergens, ["tree_nut", "peanut"]);
  assert.equal(me.email, credentials.email);
  assert.equal(me.password, undefined);
  assert.notEqual(
    (await h.db.get("SELECT password FROM users")).password,
    credentials.password,
  );
  await fetch(h.base + "/api/logout", { method: "POST", headers });
  assert.equal((await fetch(h.base + "/api/me", { headers })).status, 401);
});
test("Every evaluation profile issues a fresh isolated identity", async (t) => {
  const h = await launch();
  t.after(h.close);
  const first = await h.issue(),
    second = await h.issue();
  assert.notEqual(await identify(h.db, first), await identify(h.db, second));
  await h.db.run("UPDATE sessions SET expires=0 WHERE hash=$1", digest(first));
  assert.equal((await h.post("/api/tools/view_cart", {}, first)).status, 401);
  assert.equal((await h.post("/api/tools/view_cart", {}, second)).status, 200);
  for (const extra of [
    { city: "Unknown" },
    { diet: "unknown" },
    { budget: -1 },
    { budget: 1.5 },
    { allergens: ["unknown"] },
    { lat: 17 },
    { lng: 77, lat: 0 },
    { user_id: 1 },
  ]) {
    const res = await h.post("/api/eval/token", {
      city: "Delhi",
      diet: "veg",
      ...extra,
    });
    assert.equal(res.status, 400);
  }
});
test("Cross-origin mutations and cookie-only MCP are rejected", async (t) => {
  const h = await launch();
  t.after(h.close);
  const token = await h.issue();
  const headers = { cookie: "twiggy_session=" + token };
  assert.equal(
    (await fetch(h.base + "/mcp", { method: "POST", headers })).status,
    401,
  );
  assert.equal(
    (
      await fetch(h.base + "/api/logout", {
        method: "POST",
        headers: { ...headers, origin: "https://other.invalid" },
      })
    ).status,
    403,
  );
});
