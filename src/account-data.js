import { check } from "./errors.js";
import { rid } from "./mcp/types.js";
import { atomic } from "./db.js";

export function favorites(db, id) {
  return db
    .prepare(
      "SELECT restaurant_id FROM favorites WHERE owner=? ORDER BY saved_at DESC",
    )
    .all(id)
    .map((r) => r.restaurant_id);
}
export function accountRoutes(app, db) {
  app.get("/api/favorites", (req, res) => res.json(favorites(db, req.uid)));
  app.put("/api/favorites/:restaurant", (req, res) => {
    const key = rid.parse(req.params.restaurant);
    check(
      db.prepare("SELECT id FROM restaurants WHERE id=?").get(key),
      "RESTAURANT",
      "Restaurant not found.",
      404,
    );
    db.prepare("INSERT OR IGNORE INTO favorites VALUES (?,?,?)").run(
      req.uid,
      key,
      Date.now(),
    );
    res.json(favorites(db, req.uid));
  });
  app.delete("/api/favorites/:restaurant", (req, res) => {
    const key = rid.parse(req.params.restaurant);
    db.prepare("DELETE FROM favorites WHERE owner=? AND restaurant_id=?").run(
      req.uid,
      key,
    );
    res.json(favorites(db, req.uid));
  });
  app.get("/api/conversation", (req, res) => {
    const rows = db
      .prepare(
        "SELECT request,response FROM conversation WHERE owner=? ORDER BY id DESC LIMIT 20",
      )
      .all(req.uid);
    res.json(
      rows.reverse().flatMap((row) => [
        { user: true, text: row.request, archived: true },
        { text: row.response, archived: true },
      ]),
    );
  });
}
export function remember(db, id, request, response) {
  // History is read-only text. No preview IDs, tool arguments or actionable buttons.
  atomic(db, () => {
    db.prepare(
      "INSERT INTO conversation(owner,request,response,created_at) VALUES(?,?,?,?)",
    ).run(id, request, response, Date.now());
    db.prepare(
      "DELETE FROM conversation WHERE owner=? AND id NOT IN (SELECT id FROM conversation WHERE owner=? ORDER BY id DESC LIMIT 20)",
    ).run(id, id);
  });
}
