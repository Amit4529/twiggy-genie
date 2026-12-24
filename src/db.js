import { seedCatalogue } from "./seed.js";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
export function openDB(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT, profile TEXT NOT NULL, kind TEXT NOT NULL,
 cart TEXT NOT NULL DEFAULT '[]', revision INTEGER NOT NULL DEFAULT 0, invite TEXT UNIQUE, invite_expires INTEGER);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL REFERENCES users(id), revision INTEGER NOT NULL, snapshot TEXT NOT NULL, expires INTEGER NOT NULL, repeated INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),placed INTEGER NOT NULL, snapshot TEXT NOT NULL,cancelled INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS history ON orders(owner,placed DESC);
 `);
  atomic(db, () => {
    seedCatalogue(db);
    accountTables(db);
  });
  return db;
}
// Keep validation and mutation in a single synchronous write transaction.
export function atomic(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function user(db, id) {
  const row = db
    .prepare(
      "SELECT id,email,display_name,kind,profile,cart,revision,invite,invite_expires FROM users WHERE id=?",
    )
    .get(id);
  return {
    ...row,
    profile: JSON.parse(row.profile),
    cart: JSON.parse(row.cart),
  };
}
function accountTables(db) {
  // Existing installations already have guest sessions and carts.
  if (
    !db
      .prepare("PRAGMA table_info(users)")
      .all()
      .some((c) => c.name === "display_name")
  ) {
    db.exec("ALTER TABLE users ADD COLUMN display_name TEXT");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS order_limits(
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  city TEXT NOT NULL,
  constraints_json TEXT NOT NULL CHECK(json_valid(constraints_json)),
  PRIMARY KEY(owner,city)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS favorites(
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  saved_at INTEGER NOT NULL,
  PRIMARY KEY(owner,restaurant_id)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS city_carts(
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  city TEXT NOT NULL,
  cart TEXT NOT NULL CHECK(json_valid(cart) AND json_type(cart)='array'),
  PRIMARY KEY(owner,city)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS conversation(
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request TEXT NOT NULL,
  response TEXT NOT NULL,
  created_at INTEGER NOT NULL
 ) STRICT;
 CREATE INDEX IF NOT EXISTS conversation_owner ON conversation(owner,id DESC);`);
}
