import pg from "pg";
import { Pool as NeonPool } from "@neondatabase/serverless";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { seedCatalogue } from "./seed.js";
import { Problem } from "./errors.js";
const schemaSQL = readFileSync(
  new URL("./schema.sql", import.meta.url),
  "utf8",
);

// Keep the original JSON representation for exact quote comparisons. Timestamps
// are milliseconds, which fit JS safe integers but exceed PostgreSQL int4.
const types = {
  getTypeParser(oid, format) {
    if (oid === 114) return String;
    if (oid === 20)
      return (value) => {
        const n = Number(value);
        if (!Number.isSafeInteger(n))
          throw new RangeError("Integer outside the safe range");
        return n;
      };
    return pg.types.getTypeParser(oid, format);
  },
};
// Spaces only permits outbound web ports. Neon carries interactive PostgreSQL
// sessions over TLS WebSockets on 443. Keep direct endpoints for session SETs.
export function databaseConfig(
  url,
  space = !!(process.env.HF_SPACE_HOST || process.env.SPACE_HOST),
) {
  if (!url || !URL.canParse(url))
    throw new Error("Set DATABASE_URL to a direct PostgreSQL URL.");
  const target = new URL(url);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    !target.hostname
  )
    throw new Error("DATABASE_URL must be a PostgreSQL connection string.");
  if (target.hostname.endsWith(".neon.tech")) {
    if (target.hostname.split(".")[0].endsWith("-pooler"))
      throw new Error(
        "Use the direct Neon URL. Turn off connection pooling in the Neon Connect dialog.",
      );
    if (space) return { Pool: NeonPool, connectionString: target.href };
    target.searchParams.set("sslmode", "verify-full");
    return {
      Pool: pg.Pool,
      connectionString: target.href,
      enableChannelBinding: true,
    };
  }
  if (space)
    throw new Error("A Docker Space requires a direct Neon DATABASE_URL.");
  return { Pool: pg.Pool, connectionString: target.href };
}
export async function openDB({
  url = process.env.DATABASE_URL,
  schema = "twiggy",
  initialize = seedCatalogue,
} = {}) {
  if (!url) throw new Error("Configure DATABASE_URL or run npm run db:setup.");
  if (!/^(twiggy|test_[a-f0-9]{32})$/.test(schema))
    throw new Error("Invalid database schema.");
  const { Pool, ...config } = databaseConfig(url);
  const pool = new Pool({
    ...config,
    types,
    max: schema === "twiggy" ? 6 : 4,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 10000,
    application_name: "twiggy-genie",
  });
  pool.on("error", (error) =>
    console.error("PostgreSQL connection error", error.code),
  );
  const transaction = new AsyncLocalStorage();
  // The two drivers differ in their pool hooks. Finish session setup before
  // the first query on each physical connection, including after idle eviction.
  const initialized = new WeakSet();
  async function acquire() {
    const client = await pool.connect();
    if (!initialized.has(client)) {
      try {
        await client.query(
          "SET search_path TO " +
            schema +
            "; SET statement_timeout='20s'; SET idle_in_transaction_session_timeout='30s'",
        );
        initialized.add(client);
      } catch (error) {
        client.release(true);
        throw error;
      }
    }
    return client;
  }
  async function query(sql, values = []) {
    const tx = transaction.getStore();
    if (tx) return tx.query(sql, values);
    const client = await acquire();
    try {
      return await client.query(sql, values);
    } finally {
      client.release();
    }
  }
  const db = {
    schema,
    async all(sql, ...values) {
      return (await query(sql, values)).rows;
    },
    async get(sql, ...values) {
      return (await query(sql, values)).rows[0];
    },
    run(sql, ...values) {
      return query(sql, values);
    },
    close: () => pool.end(),
    async transaction(work) {
      if (transaction.getStore())
        throw new Error("Unexpected nested transaction");
      for (let attempt = 0; ; attempt++) {
        const client = await acquire();
        let broken = false;
        try {
          await client.query("BEGIN");
          const result = await transaction.run(client, work);
          await client.query("COMMIT");
          return result;
        } catch (error) {
          try {
            await client.query("ROLLBACK");
          } catch {
            broken = true;
          }
          if (!broken && ["40001", "40P01"].includes(error.code) && attempt < 3)
            continue;
          if (error.code === "23505" && error.constraint === "users_email_key")
            throw new Problem("EXISTS", "Email already registered.", 409);
          throw error;
        } finally {
          client.release(broken);
        }
      }
    },
  };
  try {
    await db.transaction(async () => {
      await db.run(
        "SELECT pg_advisory_xact_lock(hashtext(current_database()),hashtext($1))",
        schema,
      );
      await db.run(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await db.run(
        "CREATE TABLE IF NOT EXISTS schema_versions(version INTEGER PRIMARY KEY, applied TIMESTAMPTZ DEFAULT now())",
      );
      const { version } = await db.get(
        "SELECT max(version) AS version FROM schema_versions",
      );
      if (version === null) {
        await db.run(schemaSQL);
        await initialize(db);
        await db.run("INSERT INTO schema_versions(version) VALUES(1)");
      } else if (![1, 2].includes(version) || initialize !== seedCatalogue)
        throw new Error(
          "Target already initialized or unsupported schema version. Import requires a fresh target.",
        );
      if (version === null || version === 1) {
        await db.run(
          readFileSync(
            new URL("./migrations/002.sql", import.meta.url),
            "utf8",
          ),
        );
        await db.run("INSERT INTO schema_versions(version) VALUES(2)");
      }
    });
    return db;
  } catch (error) {
    await pool.end();
    throw error;
  }
}

export const atomic = (db, fn) => db.transaction(fn);
export async function user(db, id, lock = false) {
  const row = await db.get(
    "SELECT id,email,display_name,kind,profile,cart,revision,invite,invite_expires,chat_epoch FROM users WHERE id=$1" +
      (lock ? " FOR UPDATE" : ""),
    id,
  );
  if (!row) throw new Problem("AUTH", "Please sign in again.", 401);
  return {
    ...row,
    profile: JSON.parse(row.profile),
    cart: JSON.parse(row.cart),
  };
}
