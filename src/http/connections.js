import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { atomic } from "../db.js";
import { check } from "../errors.js";
import { consent } from "../mcp/oauth.js";
import {
  decideReview,
  newLink,
  pendingReview,
  revokeLink,
} from "../mcp/links.js";

const permission = z.enum(["read", "order"]);
const manual = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[\p{L}\p{N} .()_-]+$/u),
  permission,
  days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
});
const ticket = z.string().regex(/^[\w-]{43}$/);

export function connectionRoutes(app, db) {
  const path = "/api/connections";
  app.use(path, async (req, res, next) => {
    check(
      !req.get("authorization") &&
        (await db.get(
          "SELECT 1 FROM users WHERE id=$1 AND kind='member'",
          req.uid,
        )),
      "MEMBER",
      "Sign in to your Twiggy account to manage assistants.",
      403,
    );
    if (req.method !== "GET") {
      const vite =
        !process.env.PUBLIC_ORIGIN &&
        req.get("host") === "127.0.0.1:5173" &&
        req.get("origin") === "http://127.0.0.1:5173";
      check(
        (req.get("origin") === req.mcpOrigin || vite) &&
          req.is("application/json"),
        "ORIGIN",
        "Use your Twiggy account page to manage connections.",
        403,
      );
    }
    next();
  });
  const limit = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.get(path, async (req, res) => {
    const links = await db.all(
      `SELECT id,label,permission,created,last_used,expires,client_checkout,client IS NOT NULL AS oauth FROM assistant_links
      WHERE owner=$1 AND revoked IS NULL AND expires>$2 ORDER BY created DESC`,
      req.uid,
      Date.now(),
    );
    const events = await db.all(
      `SELECT l.label,e.action,e.outcome,e.occurred FROM assistant_events e JOIN assistant_links l ON e.link=l.id
      WHERE l.owner=$1 ORDER BY e.id DESC LIMIT 15`,
      req.uid,
    );
    res.json({
      endpoint: req.mcpOrigin + "/mcp",
      links,
      events,
      review: await pendingReview(db, req.uid),
    });
  });
  app.post(path, limit, async (req, res) => {
    const { label, permission, days } = manual.parse(req.body);
    const link = await atomic(db, () =>
      newLink(
        db,
        req.uid,
        label,
        permission,
        req.mcpOrigin + "/mcp",
        null,
        days,
      ),
    );
    res.status(201).json(link);
  });
  app.delete(path + "/:id", async (req, res) => {
    await atomic(db, () =>
      revokeLink(db, z.uuid().parse(req.params.id), req.uid),
    );
    res.json({ ok: true });
  });
  app.post(path + "/consent", limit, async (req, res) => {
    const input = z
      .strictObject({
        ticket,
        decision: z.enum(["deny", "read", "order"]).optional(),
      })
      .parse(req.body);
    res.json(await consent(db, req, input.ticket, input.decision));
  });
  app.post(path + "/review", limit, async (req, res) => {
    const input = z
      .strictObject({ ticket: z.uuid(), approve: z.boolean() })
      .parse(req.body);
    res.json(
      await atomic(db, () =>
        decideReview(db, req.uid, input.ticket, input.approve),
      ),
    );
  });
}
