import { DatabaseSync } from "node:sqlite";
import { seedCatalogue } from "../src/seed.js";

// Parent tables first. Only predetermined identifiers reach the database.
// Import runs inside the schema installation transaction on a fresh target.
const tables = [
  "restaurants",
  "dishes",
  "users",
  "sessions",
  "previews",
  "orders",
  "favorites",
  "city_carts",
  "order_limits",
  "budget_proposals",
  "conversation",
  "oauth_clients",
  "oauth_requests",
  "oauth_codes",
  "assistant_links",
  "assistant_events",
  "assistant_reviews",
  "oauth_refresh",
];
export function importSource(path) {
  return async (db) => {
    const source = new DatabaseSync(path, { readOnly: true });
    try {
      source.exec("BEGIN");
      if (
        source.prepare("PRAGMA integrity_check").get().integrity_check !==
          "ok" ||
        source.prepare("PRAGMA foreign_key_check").get()
      )
        throw new Error("SQLite integrity checks failed.");
      const existing = new Set(
        source
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
          )
          .all()
          .map((r) => r.name),
      );
      if (
        !existing.has("users") ||
        [...existing].some((n) => !tables.includes(n)) ||
        existing.has("dishes") !== existing.has("restaurants")
      )
        throw new Error("Unrecognized SQLite schema.");
      if (!existing.has("restaurants")) await seedCatalogue(db);
      const columns = await db.all(
        "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=current_schema() AND is_generated='NEVER' AND identity_generation IS DISTINCT FROM 'ALWAYS' ORDER BY ordinal_position",
      );
      for (const table of tables) {
        if (!existing.has(table)) continue;
        const cols = columns
          .filter((c) => c.table_name === table)
          .map((c) => c.column_name);
        const names = source
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((c) => c.name);
        if (!cols.length || names.some((n) => !cols.includes(n)))
          throw new Error("Unsupported source columns in " + table);
        const fields = cols.filter((n) => names.includes(n)).join(",");
        const input = source
          .prepare(`SELECT ${fields} FROM ${table} ORDER BY rowid`)
          .all();
        const keys = fields.split(",");
        for (let i = 0; i < input.length; i += 250) {
          const values = [];
          const rows = input
            .slice(i, i + 250)
            .map(
              (r) =>
                "(" + keys.map((k) => "$" + values.push(r[k])).join(",") + ")",
            );
          await db.run(
            `INSERT INTO ${table}(${fields}) VALUES ${rows.join(",")}`,
            ...values,
          );
        }
        if (
          ["assistant_events", "conversation"].includes(table) &&
          input.length
        )
          await db.run(
            `SELECT setval(pg_get_serial_sequence('${table}','id'),(SELECT max(id) FROM ${table}),true)`,
          );
        const output = await db.all(`SELECT ${fields} FROM ${table}`);
        const normalize = (rows) =>
          rows.map((row) => JSON.stringify(keys.map((k) => row[k]))).sort();
        const expected = normalize(input);
        if (
          input.length !== output.length ||
          normalize(output).some((row, i) => row !== expected[i])
        )
          throw new Error("Verification failed for " + table);
      }
    } finally {
      source.close();
    }
  };
}
