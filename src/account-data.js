import { check } from "./errors.js";
import { rid } from "./mcp/types.js";
import { atomic } from "./db.js";

export async function favorites(db, id) {
  return (
    await db.all(
      "SELECT restaurant_id FROM favorites WHERE owner=$1 ORDER BY saved_at DESC",
      id,
    )
  ).map((r) => r.restaurant_id);
}
export function accountRoutes(app, db) {
  app.get("/api/favorites", async (req, res) =>
    res.json(await favorites(db, req.uid)),
  );
  app.put("/api/favorites/:restaurant", async (req, res) => {
    const key = rid.parse(req.params.restaurant);
    check(
      await db.get("SELECT id FROM restaurants WHERE id=$1", key),
      "RESTAURANT",
      "Restaurant not found.",
      404,
    );
    await db.run(
      "INSERT INTO favorites VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
      req.uid,
      key,
      Date.now(),
    );
    res.json(await favorites(db, req.uid));
  });
  app.delete("/api/favorites/:restaurant", async (req, res) => {
    const key = rid.parse(req.params.restaurant);
    await db.run(
      "DELETE FROM favorites WHERE owner=$1 AND restaurant_id=$2",
      req.uid,
      key,
    );
    res.json(await favorites(db, req.uid));
  });
  app.get("/api/conversation", async (req, res) => {
    const rows = await db.all(
      "SELECT request,response FROM conversation WHERE owner=$1 ORDER BY id DESC LIMIT 20",
      req.uid,
    );
    res.json(
      rows.reverse().flatMap((row) => [
        { user: true, text: row.request, archived: true },
        { text: row.response, archived: true },
      ]),
    );
  });
}
export async function remember(db, id, request, response) {
  // History is read-only text. No preview IDs, tool arguments or actionable buttons.
  await atomic(db, async () => {
    await db.run(
      "INSERT INTO conversation(owner,request,response,created_at) VALUES($1,$2,$3,$4)",
      id,
      request,
      response,
      Date.now(),
    );
    await db.run(
      "DELETE FROM conversation WHERE owner=$1 AND id NOT IN (SELECT id FROM conversation WHERE owner=$2 ORDER BY id DESC LIMIT 20)",
      id,
      id,
    );
  });
}
