import { z } from "zod";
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
    const before = z.coerce
      .number()
      .int()
      .positive()
      .optional()
      .parse(req.query.before);
    const rows = await db.all(
      "SELECT id,request,response,cards FROM conversation WHERE owner=$1 AND ($2::bigint IS NULL OR id<$2) ORDER BY id DESC LIMIT 21",
      req.uid,
      before ?? null,
    );
    const page = rows
      .slice(0, 20)
      .reverse()
      .flatMap((row) => [
        { user: true, text: row.request, archived: true },
        {
          text: row.response,
          archived: true,
          ...(row.cards && { options: JSON.parse(row.cards) }),
        },
      ]);
    if (rows.length > 20) page[0].before = rows[19].id;
    res.json(page);
  });
}
// A search is a read-only starting point. Never revive old selections, tool
// arguments, decisions, receipt IDs or cart mutations from history.
export async function previousSearch(db, owner, profileKey) {
  const row = await db.get(
    "SELECT search_context,profile_key FROM conversation WHERE owner=$1 ORDER BY id DESC LIMIT 1",
    owner,
  );
  if (row?.profile_key === profileKey && row.search_context)
    return JSON.parse(row.search_context);
}
export async function remember(db, id, request, response, extra = {}) {
  const cards = response.options?.map(
    ({
      name,
      price,
      source,
      eta_minutes,
      spice_level,
      rating,
      allergens,
      portions,
    }) => ({
      name,
      price,
      source,
      eta_minutes,
      spice_level,
      rating,
      allergens,
      portions,
    }),
  );
  await atomic(db, async () => {
    const { chat_epoch } = await db.get(
      "SELECT chat_epoch FROM users WHERE id=$1 FOR UPDATE",
      id,
    );
    if (extra.epoch != null && extra.epoch !== chat_epoch) return;
    await db.run(
      "INSERT INTO conversation(owner,request,response,created_at,cards,search_context,profile_key) VALUES($1,$2,$3,$4,$5,$6,$7)",
      id,
      request,
      typeof response === "string" ? response : response.text,
      Date.now(),
      cards?.length ? JSON.stringify(cards) : null,
      extra.search ? JSON.stringify(extra.search) : null,
      extra.profileKey ?? null,
    );
  });
}
