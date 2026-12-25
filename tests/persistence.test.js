import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { launch, testDB } from "./harness.js";
import { chat } from "../src/http/chat.js";
import { message } from "./request.js";
import { importSource } from "../scripts/sqlite-source.js";
import { DatabaseSync } from "node:sqlite";
process.env.STREAM_DELAY = "0";
const credentials = {
  email: "member@example.test",
  password: "only-for-local-test",
};
const profile = { city: "Bengaluru", diet: "veg", allergens: [], budget: 850 };
function tempDB(t) {
  const dir = mkdtempSync(join(tmpdir(), "twiggy-verify-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "demo.sqlite");
}
const cookie = (res) => res.headers.get("set-cookie").split(";")[0];
test("An existing SQLite guest survives migration and PostgreSQL price changes persist", async (t) => {
  const path = tempDB(t);
  const old = new DatabaseSync(path);
  old.exec(
    `CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL,kind TEXT NOT NULL,cart TEXT NOT NULL DEFAULT '[]',revision INTEGER NOT NULL DEFAULT 0,invite TEXT UNIQUE,invite_expires INTEGER)`,
  );
  old
    .prepare(
      "INSERT INTO users(id,kind,profile,cart) VALUES ('abc','guest',?,?)",
    )
    .run(
      JSON.stringify(profile),
      JSON.stringify([{ id: "D1216", quantity: 1 }]),
    );
  old.close();
  const db = await testDB(undefined, importSource(path));
  assert.equal((await db.get("SELECT count(*) n FROM restaurants")).n, 120);
  assert.equal((await db.get("SELECT count(*) n FROM dishes")).n, 3000);
  assert.equal(
    (await db.get("SELECT json_array_length(cart) n FROM users WHERE id='abc'"))
      .n,
    1,
  );
  await db.run("UPDATE dishes SET price=175 WHERE id='D1216'");
  await db.close(true);
  await assert.rejects(
    testDB(db.schema, importSource(path)),
    /already initialized/,
  );
  const reopened = await testDB(db.schema);
  t.after(() => reopened.close());
  assert.equal(
    (await reopened.get("SELECT price FROM dishes WHERE id='D1216'")).price,
    175,
  );
  assert.equal(
    (await reopened.get("SELECT count(*) n FROM schema_versions")).n,
    2,
  );
});
test("Signup can copy a guest cart and favorites, while orders and chats stay with their original owner after restart", async (t) => {
  let h;
  t.after(() => h?.close());
  h = await launch(chat);
  const schema = h.db.schema;
  const call = (path, c, method = "GET", body) =>
    fetch(h.base + "/api/" + path, {
      method,
      headers: { cookie: c, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  const old = cookie(await h.post("/api/session", {}));
  await call("me", old, "PUT", profile);
  await call("favorites/R049", old, "PUT");
  await call("tools/add_to_cart", old, "POST", { dish_id: "D1216" });
  const guestQuote = await (
    await call("tools/preview_order", old, "POST", {})
  ).json();
  const guestOrder = await (
    await call("tools/place_order", old, "POST", {
      confirmation_id: guestQuote.confirmation_id,
    })
  ).json();
  assert.ok(guestOrder.order_id);
  await message(h, old.split("=")[1], "hey genie");
  await call("tools/add_to_cart", old, "POST", { dish_id: "D1216" });
  const preview = await (
    await call("tools/preview_order", old, "POST", {})
  ).json();
  const joined = await call("signup", old, "POST", {
    ...credentials,
    profile,
    name: "Riya",
    keepGuest: true,
  });
  assert.ok(joined.ok);
  const account = cookie(joined);
  assert.notEqual(account, old);
  assert.equal((await call("me", old)).status, 401);
  assert.deepEqual(
    (await (await call("tools/list_orders", account, "POST", {})).json())
      .orders,
    [],
  );
  assert.deepEqual(await (await call("conversation", account)).json(), []);
  assert.equal(
    (
      await call("tools/track_order", account, "POST", {
        order_id: guestOrder.order_id,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await call("tools/place_order", account, "POST", {
        confirmation_id: preview.confirmation_id,
      })
    ).status,
    409,
  );
  assert.equal(
    (await (await call("tools/view_cart", account, "POST", {})).json()).total,
    184,
  );
  const token = account.split("=")[1];
  const greeting = await message(h, token, "hey jenny");
  assert.match(greeting.text, /Riya/);
  assert.equal((await message(h, token, "review cart")).kind, "preview");
  assert.equal((await message(h, token, "yes")).kind, "ordered");
  await call("tools/add_to_cart", account, "POST", { dish_id: "D0005" });
  await call("logout", account, "POST", {});
  await h.close(true);
  h = await launch(chat, schema);
  const other = cookie(await h.post("/api/session", {}));
  assert.deepEqual(await (await call("favorites", other)).json(), []);
  assert.deepEqual(await (await call("conversation", other)).json(), []);
  assert.equal(
    (await (await call("tools/view_cart", other, "POST", {})).json()).total,
    0,
  );
  await call("me", other, "PUT", profile);
  await call("tools/add_to_cart", other, "POST", { dish_id: "D1216" });
  const another = await (
    await call("tools/preview_order", other, "POST", {})
  ).json();
  assert.ok(
    (
      await call("tools/place_order", other, "POST", {
        confirmation_id: another.confirmation_id,
      })
    ).ok,
  );
  const oldPage = await (await call("me", other)).json();
  const member = cookie(await call("login", other, "POST", credentials));
  assert.equal((await call("me", other)).status, 401);
  const stale = await fetch(h.base + "/api/tools/view_cart", {
    method: "POST",
    headers: {
      cookie: member,
      "X-Twiggy-Session": oldPage.sessionKey,
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(stale.status, 409);
  assert.equal((await (await call("me", member)).json()).profile.budget, 850);
  assert.equal(
    (await (await call("tools/view_cart", member, "POST", {})).json()).items[0]
      .id,
    "D0005",
  );
  assert.deepEqual(await (await call("favorites", member)).json(), ["R049"]);
  const orders = await (
    await call("tools/list_orders", member, "POST", {})
  ).json();
  assert.equal(orders.orders.length, 1);
  assert.notEqual(orders.orders[0].order_id, guestOrder.order_id);
  const history = await (await call("conversation", member)).json();
  assert.equal(history.length, 6);
  assert.ok(
    history.every(
      (row) => row.archived && !row.confirmation_id && !row.preview,
    ),
  );
  await call("conversation", member, "DELETE");
  assert.deepEqual(await (await call("conversation", member)).json(), []);
});
test("Search and menu read changed PostgreSQL rows immediately", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue();
  await h.db.run("UPDATE dishes SET price=33 WHERE id='D0001'");
  const query = async (name, args) =>
    (await h.post("/api/tools/" + name, args, token)).json();
  assert.equal(
    (await query("get_menu", { restaurant_id: "R001" })).dishes[0].price,
    33,
  );
  assert.equal(
    (await query("search_restaurants", { max_price: 34 })).restaurants[0].id,
    "R001",
  );
  await h.db.run("UPDATE restaurants SET is_open=0 WHERE id='R001'");
  assert.deepEqual(
    (await query("search_restaurants", { max_price: 34 })).restaurants,
    [],
  );
});
