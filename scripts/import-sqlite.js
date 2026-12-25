import { openDB } from "../src/db.js";
import { importSource } from "./sqlite-source.js";
const path = process.argv[2];
if (!path || !process.env.DATABASE_URL)
  throw new Error(
    "Supply a SQLite source path and configure a fresh DATABASE_URL.",
  );
const target = new URL(process.env.DATABASE_URL);
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) &&
  !process.argv.includes("--allow-remote-import")
)
  throw new Error(
    "For a private hosted database explicitly opt in with --allow-remote-import. The source can contain personal data and credentials.",
  );
try {
  const db = await openDB({ initialize: importSource(path) });
  await db.close();
  console.log(
    "PostgreSQL import complete. Verified all source rows. SQLite was opened read-only.",
  );
} catch (error) {
  console.error(
    "Import failed. Check the source file, credentials and that the target is fresh.",
    error.code || "Validation failed",
  );
  process.exitCode = 1;
}
