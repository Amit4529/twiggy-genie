import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { testDB } from "./harness.js";
import { create, identify } from "../src/auth.js";
import { atomic, databaseConfig } from "../src/db.js";
import { commerce } from "../src/commerce.js";

test("Neon configuration validates the endpoint and requires verified TLS", () => {
  const url =
    "postgresql://demo@ep-example.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
  const cfg = databaseConfig(url, false);
  assert.equal(
    new URL(cfg.connectionString).searchParams.get("sslmode"),
    "verify-full",
  );
  assert.equal(cfg.enableChannelBinding, true);
  assert.throws(
    () => databaseConfig(url.replace("example.", "example-pooler.")),
    /direct/,
  );
  assert.throws(() => databaseConfig("http://bad.host/"), /PostgreSQL/);
});
test("Two pools share one schema installation and serialize simultaneous cart edits and checkout", async (t) => {
  const schema = "test_" + randomUUID().replaceAll("-", "");
  const [first, second] = await Promise.all([testDB(schema), testDB(schema)]);
  t.after(async () => {
    await second.close(true);
    await first.close();
  });
  assert.equal((await second.get("SELECT count(*) n FROM dishes")).n, 3000);
  const user = await identify(
    first,
    await create(first, { city: "Pune", diet: "veg", budget: 4000 }),
  );
  const add = (db) =>
    commerce(db, user, "add_to_cart", { dish_id: "D0558", quantity: 1 });
  await Promise.all(
    Array.from({ length: 8 }, (_, i) => add(i % 2 ? first : second)),
  );
  const preview = await commerce(second, user, "preview_order", {});
  assert.equal(preview.total, 800);
  assert.equal(preview.items[0].quantity, 8);
  const place = (db) =>
    commerce(db, user, "place_order", {
      confirmation_id: preview.confirmation_id,
    });
  const attempts = await Promise.allSettled([
    place(first),
    place(second),
    place(first),
  ]);
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(
    attempts
      .filter((r) => r.status === "rejected")
      .every((r) => r.reason.code === "CONFIRMATION"),
  );
  assert.equal((await second.get("SELECT count(*) n FROM orders")).n, 1);
  assert.equal((await commerce(first, user, "view_cart", {})).total, 0);
});
test("A failed migration is rolled back. A new attempt and pooled reads still work", async (t) => {
  const schema = "test_" + randomUUID().replaceAll("-", "");
  await assert.rejects(
    testDB(schema, async (db) => {
      await db.run(
        "INSERT INTO users(id,kind,profile) VALUES('bad','guest','{}')",
      );
      throw new Error("aborted migration");
    }),
    /aborted migration/,
  );
  const db = await testDB(schema);
  t.after(() => db.close());
  assert.equal((await db.get("SELECT count(*) n FROM users")).n, 0);
  await assert.rejects(
    atomic(db, async () => {
      await db.run("UPDATE dishes SET price=75 WHERE id='D0558'");
      await db.run("UPDATE dishes SET price=-5 WHERE id='D0558'");
    }),
    { code: "23514" },
  );
  assert.equal(
    (await db.get("SELECT price FROM dishes WHERE id='D0558'")).price,
    100,
  );
});
