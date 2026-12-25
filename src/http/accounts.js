import { rateLimit } from "express-rate-limit";
import { create, signup, login, digest, identify } from "../auth.js";
import { guestProfile, allergens } from "../profile.js";
import { cities } from "../geo.js";
import { atomic, user } from "../db.js";
import { updateProfile } from "../cart.js";
import { accountRoutes } from "../account-data.js";
import { check } from "../errors.js";
import { authenticateLink } from "../mcp/links.js";
export const sessionKey = (token) => digest("browser:" + token);
const cookie = "twiggy_session";
const options = {
  httpOnly: true,
  secure:
    process.env.NODE_ENV === "production" ||
    process.env.SECURE_COOKIE === "1" ||
    !!(process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL),
  sameSite: "strict",
  path: "/",
};
export function accounts(app, db) {
  const limit = rateLimit({
    windowMs: 60000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.get("/api/options", async (_, res) => {
    const cuisines = Object.fromEntries(
      Object.keys(cities).map((c) => [c, []]),
    );
    const terms = {};
    for (const r of await db.all(
      "SELECT city,cuisine FROM restaurants WHERE is_open=1 GROUP BY city,cuisine ORDER BY min(id)",
    )) {
      cuisines[r.city]?.push(r.cuisine);
    }
    for (const { cuisine, name } of await db.all(
      "SELECT DISTINCT r.cuisine,d.name FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=1",
    )) {
      const labels = (terms[cuisine] ??= []);
      for (const term of ["Dosa", "Idli", "Chicken", "Rice", "Chole", "Paneer"])
        if (name.includes(term) && !labels.includes(term)) labels.push(term);
    }
    res.json({ cities, allergens, cuisines, terms });
  });
  app.post("/api/session", limit, async (req, res) => {
    const token = req
      .get("cookie")
      ?.match(/(?:^|;\s*)twiggy_session=([\w-]+)/)?.[1];
    if (token) {
      try {
        await identify(db, token);
        return res.json({ ok: true });
      } catch (error) {
        if (error.status !== 401) throw error;
      }
    }
    const guest = await create(db, guestProfile, "guest");
    res
      .cookie(cookie, guest, { ...options, maxAge: 86400000 })
      .json({ ok: true });
  });
  app.post("/api/eval/token", limit, async (req, res) =>
    res.json({ token: await create(db, req.body) }),
  );
  for (const [path, fn] of Object.entries({ signup, login })) {
    app.post("/api/" + path, limit, async (req, res) => {
      const prior = req
        .get("cookie")
        ?.match(/(?:^|;\s*)twiggy_session=([\w-]+)/)?.[1];
      const token = await fn(db, req.body, prior);
      res
        .cookie(cookie, token, { ...options, maxAge: 86400000 })
        .json({ ok: true });
    });
  }
  app.use(["/api", "/mcp"], async (req, res, next) => {
    const bearer = req.get("authorization");
    const mcp = req.baseUrl.toLowerCase() === "/mcp";
    if (bearer || mcp) {
      check(
        /^Bearer [\w-]+$/i.test(bearer ?? ""),
        "AUTH",
        "Bearer token required.",
        401,
      );
      req.token = bearer.slice(7);
      if (mcp && /^tw_[\w-]{43}$/.test(req.token)) {
        req.assistant = await authenticateLink(
          db,
          digest(req.token),
          req.mcpOrigin + "/mcp",
        );
        req.uid = req.assistant.owner;
        return next();
      }
    } else
      req.token = req
        .get("cookie")
        ?.match(/(?:^|;\s*)twiggy_session=([\w-]+)/)?.[1];
    req.uid = await identify(db, req.token);
    const expected = req.get("X-Twiggy-Session");
    check(
      !expected || expected === sessionKey(req.token),
      "SESSION_CHANGED",
      "Account changed. Reload to continue.",
      409,
    );
    res.set("Cache-Control", "private, no-store");
    next();
  });
  accountRoutes(app, db);
  app.post("/api/logout", async (req, res) => {
    await db.run("DELETE FROM sessions WHERE hash=$1", digest(req.token));
    res.clearCookie(cookie, options).json({ ok: true });
  });
  app.get("/api/me", async (req, res) => {
    const { email, display_name, profile, kind, invite, invite_expires } =
      await user(db, req.uid);
    res.json({
      sessionKey: sessionKey(req.token),
      email,
      name: display_name,
      profile,
      kind,
      profileVersion: digest(JSON.stringify(profile)),
      savedCartOnHold: !!(await db.get(
        "SELECT 1 FROM city_carts WHERE owner=$1 AND city=$2",
        req.uid,
        profile.city,
      )),
      sharing: !!invite && invite_expires > Date.now(),
    });
  });
  app.put("/api/me", async (req, res) =>
    res.json(await atomic(db, () => updateProfile(db, req.uid, req.body))),
  );
}
