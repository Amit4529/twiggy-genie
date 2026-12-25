import { openDB } from "../src/db.js";
const db = await openDB();
try {
  const stats = await db.get(
    "SELECT (SELECT max(version) FROM schema_versions) AS version, (SELECT count(*) FROM restaurants) AS restaurants, (SELECT count(*) FROM dishes) AS dishes",
  );
  console.log("PostgreSQL schema ready", stats);
} finally {
  await db.close();
}
