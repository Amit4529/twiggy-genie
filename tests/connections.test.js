import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { connect, callTool } from "../src/mcp/client.js";
import { digest } from "../src/auth.js";

async function fixture(t) {
  const h = await launch();
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map((c) => c.close()));
    await h.close();
  });
  async function account(email) {
    const signup = await h.post("/api/signup", {
      email,
      password: "test-member-123",
      profile: { city: "Pune", diet: "veg", budget: 4000 },
    });
    assert.equal(signup.status, 200);
    const cookie = signup.headers.get("set-cookie").split(";")[0];
    return (suffix = "", body, method = body ? "POST" : "GET") =>
      fetch(h.base + "/api/connections" + suffix, {
        method,
        headers: { cookie, origin: h.base, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
  }
  const member = await account("me@example.org");
  const inspect = async () => (await member()).json();
  async function link(permission = "order") {
    const res = await member("", {
      label: "My assistant",
      permission,
      days: 7,
    });
    assert.equal(res.status, 201);
    const data = await res.json();
    const client = await connect(h.base + "/mcp", data.token);
    clients.push(client);
    return {
      ...data,
      client,
      call: (name, args) => callTool(client, name, args),
    };
  }
  return { ...h, account, member, link, inspect };
}

test("Only members in the browser manage credentials. Read-only tokens never reach account or write routes", async (t) => {
  const { member, link, inspect, issue, db, post, base } = await fixture(t);
  const raw = { label: "Demo", permission: "order", days: 1 };
  const evalToken = await issue();
  assert.equal((await post("/api/connections", raw, evalToken)).status, 403);
  const guest = await post("/api/session", {});
  const cookie = guest.headers.get("set-cookie").split(";")[0];
  assert.equal(
    (await fetch(base + "/api/connections", { headers: { cookie } })).status,
    403,
  );
  assert.equal((await member("", { ...raw, days: 999 })).status, 400);
  const a = await link("read");
  assert.equal(
    (await post("/api/tools/add_to_cart", { dish_id: "D0558" }, a.token))
      .status,
    401,
  );
  assert.equal((await post("/api/connections", raw, a.token)).status, 401);
  assert.equal((await a.call("view_cart")).total, 0);
  const tools = (await a.client.listTools()).tools;
  assert.deepEqual(tools.map((x) => x.name).sort(), [
    "get_menu",
    "list_orders",
    "search_restaurants",
    "track_order",
    "view_cart",
  ]);
  assert.ok(tools.every((x) => x.annotations.readOnlyHint));
  await assert.rejects(a.call("add_to_cart", { dish_id: "D0558" }));
  const result = await inspect();
  assert.equal(result.events[0].action, "view_cart");
  assert.ok(result.links[0].last_used);
  assert.ok(!JSON.stringify(result).includes(a.token));
  assert.equal(
    (await db.get("SELECT credential FROM assistant_links")).credential,
    digest(a.token),
  );
  await db.run("UPDATE assistant_links SET access_until=0");
  assert.equal((await post("/mcp", {}, a.token)).status, 401);
});

test("Checkout bound to one assistant and owner. Two distinct Twiggy approvals for a ₹2,100 order", async (t) => {
  const { link, member, inspect, post, account, db } = await fixture(t);
  const other = await account("someone@example.org");
  const a = await link(),
    b = await link();
  await a.call("add_to_cart", { dish_id: "D0558", quantity: 21 });
  const place = (r, c = a) =>
    c.call("place_order", { confirmation_id: r.confirmation_id });
  const decide = (ticket, who = member) =>
    who("/review", { ticket, approve: true });
  const first = await a.call("preview_order");
  const review = (await inspect()).review;
  assert.equal(first.approval_url, undefined);
  assert.match(first.approval_message, /explicit yes/);
  assert.equal(review.cart.total, 2100);
  assert.ok(!JSON.stringify(review).includes(first.confirmation_id));
  await assert.rejects(place(first), { code: "APPROVAL" });
  assert.equal((await decide(review.ticket, other)).status, 409);
  assert.equal(
    (
      await post(
        "/api/connections/review",
        { ticket: review.ticket, approve: true },
        a.token,
      )
    ).status,
    401,
  );
  assert.equal((await decide(review.ticket)).status, 200);
  assert.equal((await decide(review.ticket)).status, 409);
  await assert.rejects(place(first, b), { code: "CONFIRMATION" });
  const second = await place(first);
  assert.ok(second.requires_second_confirmation);
  await assert.rejects(place(second), { code: "APPROVAL" });
  await assert.rejects(place(first));
  const next = (await inspect()).review;
  assert.notEqual(next.ticket, review.ticket);
  assert.equal(next.repeated, 1);
  assert.equal((await decide(next.ticket)).status, 200);
  const results = await Promise.allSettled([place(second), place(second)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await a.call("list_orders")).orders.length, 1);
  assert.equal((await inspect()).review, null);
  assert.deepEqual(
    await db.all(
      "SELECT conname FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND contype='f' AND NOT convalidated",
    ),
    [],
  );
});

test("An order connection can confirm a quoted total in chat, once per challenge", async (t) => {
  const { link, inspect } = await fixture(t);
  const a = await link(),
    b = await link();
  const confirm = (
    r,
    user_confirmation = "confirm",
    confirmed_total = r.total,
    client = a,
  ) =>
    client.call("place_order", {
      confirmation_id: r.confirmation_id,
      user_confirmation,
      confirmed_total,
    });
  await a.call("add_to_cart", { dish_id: "D0558", quantity: 21 });
  const first = await a.call("preview_order");
  await assert.rejects(confirm(first, "confirm", 2099), { code: "APPROVAL" });
  await assert.rejects(confirm(first, "confirm_again"), { code: "APPROVAL" });
  await assert.rejects(confirm(first, "confirm", 2100, b), {
    code: "CONFIRMATION",
  });
  const second = await confirm(first);
  assert.match(second.approval_message, /second explicit yes/);
  await assert.rejects(confirm(first));
  await assert.rejects(confirm(second), { code: "APPROVAL" });
  assert.equal((await a.call("list_orders")).orders.length, 0);
  const results = await Promise.allSettled([
    confirm(second, "confirm_again"),
    confirm(second, "confirm_again"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await inspect()).review, null);
  await a.call("add_to_cart", { dish_id: "D0558" });
  const small = await a.call("preview_order");
  assert.equal((await confirm(small)).status, "PLACED");
  await assert.rejects(confirm(small));
  assert.equal((await a.call("list_orders")).orders.length, 2);
});

test("Existing grants retain their original browser-only approval until reconnected", async (t) => {
  const { link, db } = await fixture(t);
  const a = await link();
  await db.run("UPDATE assistant_links SET client_checkout=false");
  await a.call("add_to_cart", { dish_id: "D0558" });
  const preview = await a.call("preview_order");
  assert.match(preview.approval_url, /#review=/);
  await assert.rejects(
    a.call("place_order", {
      confirmation_id: preview.confirmation_id,
      user_confirmation: "confirm",
      confirmed_total: 100,
    }),
  );
});

test("Decline, cart edits and revocation invalidate pending approvals without placing an order", async (t) => {
  const { member, account, link, inspect, post } = await fixture(t);
  const a = await link();
  const other = await account("other@example.org");
  await a.call("add_to_cart", { dish_id: "D0558" });
  const fresh = async () => {
    const { confirmation_id } = await a.call("preview_order");
    const { ticket } = (await inspect()).review;
    return { ticket, confirmation_id };
  };
  const one = await fresh();
  assert.equal(
    (await member("/review", { ticket: one.ticket, approve: false })).status,
    200,
  );
  await assert.rejects(
    a.call("place_order", { confirmation_id: one.confirmation_id }),
  );
  const two = await fresh();
  await a.call("add_to_cart", { dish_id: "D0558" });
  assert.equal(
    (await member("/review", { ticket: two.ticket, approve: true })).status,
    409,
  );
  await fresh();
  assert.equal((await other("/" + a.id, {}, "DELETE")).status, 404);
  assert.equal((await member("/" + a.id, {}, "DELETE")).status, 200);
  const result = await inspect();
  assert.equal(result.review, null);
  assert.equal(result.links.length, 0);
  assert.equal(result.events[0].action, "revoked");
  assert.equal((await post("/mcp", {}, a.token)).status, 401);
});
