import test from "node:test";
import assert from "node:assert/strict";
import { testDB } from "./harness.js";
import { create, identify } from "../src/auth.js";
import { commerce } from "../src/commerce.js";
import { profile, allergens } from "../src/profile.js";
import { dishes, restaurants } from "../src/seed.js";
import { quoteCart } from "../src/cart.js";
import { loadCartItems } from "../src/catalog.js";
import { chat } from "../src/http/chat.js";
import { launch } from "./harness.js";
import { message } from "./request.js";
import { answer, withModel } from "./model-fixture.js";
import { remember } from "../src/account-data.js";
import { meal } from "../src/agent/context.js";
process.env.STREAM_DELAY = "0";

test("All 3,000 dish IDs against four diets and seven individual exclusions", async (t) => {
  const db = await testDB();
  t.after(() => db.close());
  let checks = 0;
  const products = await loadCartItems(db, [...dishes.keys()]);
  for (const r of restaurants) {
    const p = profile.parse({ city: r.city, diet: "nonveg", budget: 10000 });
    for (const d of dishes.values()) {
      if (d.restaurant_id !== r.id) continue;
      const trial = async (diet, avoid, allowed) => {
        checks++;
        const quote = () =>
          quoteCart(
            products,
            { profile: { ...p, diet, allergens: avoid }, revision: 0 },
            [{ id: d.id, quantity: 1 }],
          );
        if (!allowed || !r.is_open)
          assert.throws(
            quote,
            (err) => ["CLOSED", "DIET", "ALLERGEN"].includes(err.code),
            d.id,
          );
        else assert.equal(quote().total, d.price, d.id);
      };
      await trial("veg", [], d.veg_type === "veg");
      await trial("jain", [], d.veg_type === "veg" && d.jain_friendly);
      await trial(
        "eggetarian",
        [],
        d.veg_type === "veg" || d.veg_type === "egg",
      );
      await trial("nonveg", [], true);
      for (const allergen of allergens)
        await trial("nonveg", [allergen], !d.allergens.includes(allergen));
    }
  }
  assert.equal(checks, 33000);
  assert.deepEqual(
    await db.all(
      "SELECT conname FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND contype='f' AND NOT convalidated",
    ),
    [],
  );
  assert.equal(
    (
      await db.get(
        "SELECT CASE WHEN bool_and(indisvalid) THEN 'ok' ELSE 'invalid' END AS integrity_check FROM pg_index JOIN pg_class ON oid=indexrelid WHERE relnamespace=current_schema()::regnamespace",
      )
    ).integrity_check,
    "ok",
  );
});

test("Negative and fractional orders, conflicts and tighter repeated money or time limits never become a one-item checkout", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue({ city: "Bengaluru", diet: "veg", budget: 900 });
  for (const phrase of [
    "order -1 dosa",
    "order 1.5 dosa",
    "add 1/2 dosa",
    "order 0 dosa",
    "order 100 dosa",
    "order dosa under 0",
    "order dosa in 0 minutes",
    "order dosa under 500 under 100",
    "order dosa in 60 minutes within 1 minute",
  ]) {
    const r = await message(h, token, phrase);
    assert.ok(["clarify", "refuse"].includes(r.kind), phrase + " " + r.text);
    assert.ok(!r.tools.includes("add_to_cart"));
  }
  assert.equal(
    (await (await h.post("/api/tools/view_cart", {}, token)).json()).total,
    0,
  );
});

test("Real provider regressions preserve dish phrases and distinguish a cuisine, a preparation and a spice question", async (t) => {
  const { say, requests } = await withModel(t, [
    answer({ dish: "dosa", cuisine: "South Indian" }),
    answer({ dish: "sweet", cuisine: "Indian" }),
    answer({ dish: "paneer momos" }),
  ]);
  const first = await say(
    "I fancy a crispy South Indian crepe made from fermented rice batter. Which ones are available?",
  );
  assert.ok(first.options.every((x) => /dosa/i.test(x.name)));
  const question = await say("How spicy is the first one?");
  assert.equal(requests.length, 1);
  assert.ok(question.tools.includes("get_menu"));
  assert.ok(
    question.text.includes("spice " + first.options[0].spice_level + "/5"),
  );
  const sweets = await say(
    "Yaar aaj kuch meetha khane ka mann hai teen sau se kam mein kya milega?",
  );
  assert.ok(
    sweets.options.every(
      (d) =>
        d.price < 300 && /chikki|brownie|rasmalai|jamun|custard/i.test(d.name),
    ),
  );
  const missing = await say(
    "I would love some paneer momos within ₹300. Please don't substitute anything.",
  );
  assert.equal(missing.kind, "refuse");
  assert.match(missing.text, /paneer momos/);
});

test("Twenty simultaneous writes against one revision yield one add and one eventual order", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue();
  const call = (name, args = {}) => h.post("/api/tools/" + name, args, token);
  const contenders = await Promise.all(
    Array.from({ length: 20 }, () =>
      call("add_to_cart", { revision: 0, dish_id: "D0001" }),
    ),
  );
  assert.equal(contenders.filter((r) => r.ok).length, 1);
  assert.equal(contenders.filter((r) => r.status === 409).length, 19);
  const { confirmation_id } = await (await call("preview_order")).json();
  const paid = await Promise.all(
    Array.from({ length: 20 }, () => call("place_order", { confirmation_id })),
  );
  assert.equal(paid.filter((r) => r.ok).length, 1);
  assert.equal(paid.filter((r) => r.status === 409).length, 19);
  assert.equal((await (await call("list_orders")).json()).orders.length, 1);
  assert.equal((await (await call("view_cart")).json()).total, 0);
});

test("Concurrent chat requests serialize per session, other users are independent", async (t) => {
  let ready, release;
  const started = new Promise((r) => (ready = r)),
    go = new Promise((r) => (release = r));
  const h = await launch((db) =>
    chat(db, {
      configured: () => true,
      interpret: async () => {
        ready();
        await go;
        return { source: "offline" };
      },
    }),
  );
  t.after(h.close);
  const a = await h.issue(),
    b = await h.issue();
  const slow = message(h, a, "Something crispy on a rainy day?");
  await started;
  try {
    assert.equal((await h.post("/api/chat", { text: "yes" }, a)).status, 409);
    assert.equal((await message(h, b, "add dosa")).kind, "preview");
  } finally {
    release();
  }
  await slow;
  assert.equal((await message(h, a, "yes")).kind, "clarify");
  assert.equal((await h.db.get("select count(*) n from orders")).n, 0);
});

test("Reject malformed evaluation profiles, out-of-range filters, unknown tools and expired sessions", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const post = h.post;
  for (const profile of [
    { diet: "unknown", city: "Pune" },
    { city: "Bengaluru", diet: "veg", budget: 0 },
    { city: "Mumbai", diet: "jain", allergens: ["unknown"] },
    { city: "Delhi", diet: "eggetarian", lat: 0, lng: 0 },
  ]) {
    assert.equal((await post("/api/eval/token", profile)).status, 400);
  }
  const token = await h.issue();
  for (const [tool, args] of [
    ["add_to_cart", { dish_id: "D0001", quantity: 0.5 }],
    ["edit_cart", { mode: "set", quantity: 1 }],
    ["search_restaurants", { min_rating: 5.1 }],
    ["place_order", {}],
  ]) {
    assert.equal((await post("/api/tools/" + tool, args, token)).status, 400);
  }
  assert.equal((await post("/api/tools/unknown", {}, token)).status, 404);
  assert.equal(
    (await post("/api/chat", { text: " ".repeat(50) }, token)).status,
    400,
  );
  assert.equal(
    (await post("/api/chat", { text: "a".repeat(1001) }, token)).status,
    400,
  );
  await h.db.run("UPDATE sessions SET expires=0");
  assert.equal((await post("/api/tools/view_cart", {}, token)).status, 401);
  assert.equal((await post("/mcp", {}, token)).status, 401);
});

test("Memory pages in batches of 20 exchanges, is user-specific and can be cleared", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const a = await h.issue(),
    b = await h.issue();
  for (let i = 0; i < 25; i++)
    await remember(
      h.db,
      await identify(h.db, a),
      "request " + i,
      "response " + i,
    );
  const read = async (token, method = "GET") =>
    (
      await fetch(h.base + "/api/conversation", {
        method,
        headers: { Authorization: "Bearer " + token },
      })
    ).json();
  const rows = await read(a);
  assert.equal(rows.length, 40);
  assert.equal(rows[0].text, "request 5");
  const older = await (
    await fetch(h.base + "/api/conversation?before=" + rows[0].before, {
      headers: { Authorization: "Bearer " + a },
    })
  ).json();
  assert.equal(older.length, 10);
  assert.equal(older[0].text, "request 0");
  assert.equal(older.at(-1).text, "response 4");
  assert.equal(rows.at(-1).text, "response 24");
  assert.deepEqual(await read(b), []);
  await read(a, "DELETE");
  assert.deepEqual(await read(a), []);
});

test("Group edits cannot exceed the host budget, change restaurants, reuse a revoked link or approve a stale cart", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  const a = await h.issue({ city: "Pune", diet: "veg", budget: 200 }),
    b = await h.issue({ city: "Pune", diet: "nonveg" });
  const host = (name, args = {}) => h.post("/api/tools/" + name, args, a);
  assert.ok((await host("add_to_cart", { dish_id: "D0558" })).ok);
  const code = (await (await h.post("/api/invites", {}, a)).json()).code;
  const path = "/api/group/" + code;
  const { confirmation_id } = await (await host("preview_order")).json();
  const add = (dish_id, quantity = 1) => h.post(path, { dish_id, quantity }, b);
  assert.equal((await add("D0558", 2)).status, 400);
  assert.equal((await add("D0001")).status, 404);
  const other = await add("D0101");
  assert.equal(other.status, 400);
  assert.equal((await other.json()).code, "SPLIT");
  assert.ok((await add("D0558")).ok);
  assert.equal((await host("place_order", { confirmation_id })).status, 409);
  const revoked = await fetch(h.base + "/api/invites", {
    method: "DELETE",
    headers: { Authorization: "Bearer " + a },
  });
  assert.ok(revoked.ok);
  assert.equal((await add("D0558")).status, 404);
});

test("Exact threshold, rejection after expiry and retry cannot create duplicate high-value orders", async (t) => {
  const db = await testDB();
  t.after(() => db.close());
  for (const total of [1999, 2000, 2001]) {
    const owner = await identify(
      db,
      await create(db, { city: "Pune", diet: "veg", budget: total }),
    );
    const tool = (name, args = {}) => commerce(db, owner, name, args);
    await db.run("UPDATE dishes SET price=$1 WHERE id='D0558'", total);
    await tool("add_to_cart", { dish_id: "D0558" });
    const first = await tool("preview_order");
    const result = await tool("place_order", {
      confirmation_id: first.confirmation_id,
    });
    await assert.rejects(
      () => tool("place_order", { confirmation_id: first.confirmation_id }),
      /expired/,
    );
    if (total <= 2000) assert.equal(result.status, "PLACED");
    else {
      assert.ok(result.requires_second_confirmation);
      await db.run("UPDATE previews SET expires=1 WHERE owner=$1", owner);
      await assert.rejects(
        () => tool("place_order", { confirmation_id: result.confirmation_id }),
        /expired/,
      );
      assert.equal((await tool("list_orders")).orders.length, 0);
    }
  }
});

test("India meal windows switch on the hour and support offline meal suggestions", async (t) => {
  for (const [hour, name] of [
    [0, "Dinner"],
    [5, "Breakfast"],
    [11, "Lunch"],
    [16, "Evening snacks"],
    [19, "Dinner"],
  ]) {
    assert.equal(
      meal(
        new Date(
          "2026-06-10T" + String(hour).padStart(2, "0") + ":00:00+05:30",
        ),
      ).name,
      name,
    );
  }
  const { say, requests } = await withModel(t, []);
  const r = await say("Suggest food for now");
  assert.equal(requests.length, 0);
  assert.equal(r.kind, "options");
  assert.ok(r.options.length > 0);
});
