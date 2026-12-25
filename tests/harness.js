import { openDB } from "../src/db.js";
import { build } from "../src/http/app.js";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { parseEnv } from "node:util";
import { existsSync, readFileSync } from "node:fs";

// Never inherit the web server's DATABASE_URL for a test or evaluation.
const local = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
export function testDatabaseUrl() {
  const url = process.env.TEST_DATABASE_URL || local.TEST_DATABASE_URL;
  if (!url || url === (process.env.DATABASE_URL || local.DATABASE_URL))
    throw new Error(
      "Set a separate TEST_DATABASE_URL or run npm run db:setup.",
    );
  return url;
}
export async function testDB(
  schema = "test_" + randomUUID().replaceAll("-", ""),
  initialize,
) {
  const url = testDatabaseUrl();
  if (!/^test_[a-f0-9]{32}$/.test(schema))
    throw new Error("Invalid test schema.");
  const db = await openDB({ url, schema, initialize });
  const end = db.close;
  db.close = async (keep) => {
    try {
      if (keep !== true) await db.run("DROP SCHEMA " + schema + " CASCADE");
    } finally {
      await end();
    }
  };
  return db;
}
export async function launch(agent, schema) {
  const db = await testDB(schema);
  const server = build(db, agent).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, body, token) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
  async function issue(profile = { city: "Bengaluru", diet: "veg" }) {
    const res = await post("/api/eval/token", profile);
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()).token;
  }
  async function close(keep) {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
    await db.close(keep);
  }
  return { db, server, base, post, issue, close };
}
