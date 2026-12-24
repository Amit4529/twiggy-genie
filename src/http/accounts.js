import { rateLimit } from "express-rate-limit";
import { create, signup, login, digest, identify } from "../auth.js";
import { guestProfile, allergens } from "../profile.js";
import { cities } from "../geo.js";
import { atomic, user } from "../db.js";
import { updateProfile } from "../cart.js";
import { accountRoutes } from "../account-data.js";
import { check } from "../errors.js";
const cookie = "twiggy_session";
const options = {
  httpOnly: true,
  secure: process.env.SECURE_COOKIE === "1",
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
  app.get("/api/options", (_, res) => {
    const cuisines = Object.fromEntries(
      Object.keys(cities).map((c) => [c, []]),
    );
    const terms = {};
    for (const r of db
      .prepare(
        "SELECT city,cuisine FROM restaurants WHERE is_open=1 GROUP BY city,cuisine ORDER BY min(id)",
      )
      .all()) {
      cuisines[r.city]?.push(r.cuisine);
    }
    for (const { cuisine, name } of db
      .prepare(
        "SELECT DISTINCT r.cuisine,d.name FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=1",
      )
      .all()) {
      const labels = (terms[cuisine] ??= []);
      for (const term of ["Dosa", "Idli", "Chicken", "Rice", "Chole", "Paneer"])
        if (name.includes(term) && !labels.includes(term)) labels.push(term);
    }
    res.json({ cities, allergens, cuisines, terms });
  });
  app.post("/api/session", limit, (req, res) => {
    const token = req
      .get("cookie")
      ?.match(/(?:^|;\s*)twiggy_session=([\w-]+)/)?.[1];
    if (token) {
      try {
        identify(db, token);
        return res.json({ ok: true });
      } catch (error) {
        if (error.status !== 401) throw error;
      }
    }
    const guest = create(db, guestProfile, "guest");
    res
      .cookie(cookie, guest, { ...options, maxAge: 86400000 })
      .json({ ok: true });
  });
  app.post("/api/eval/token", limit, (req, res) =>
    res.json({ token: create(db, req.body) }),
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
  app.use(["/api", "/mcp"], (req, res, next) => {
    const bearer = req.get("authorization");
    if (bearer || req.baseUrl === "/mcp") {
      check(
        /^Bearer [\w-]+$/i.test(bearer ?? ""),
        "AUTH",
        "Bearer token required.",
        401,
      );
      req.token = bearer.slice(7);
    } else
      req.token = req
        .get("cookie")
        ?.match(/(?:^|;\s*)twiggy_session=([\w-]+)/)?.[1];
    req.uid = identify(db, req.token);
    next();
  });
  accountRoutes(app, db);
  app.post("/api/logout", (req, res) => {
    db.prepare("DELETE FROM sessions WHERE hash=?").run(digest(req.token));
    res.clearCookie(cookie, options).json({ ok: true });
  });
  app.get("/api/me", (req, res) => {
    const { email, display_name, profile, kind, invite, invite_expires } = user(
      db,
      req.uid,
    );
    res.json({
      email,
      name: display_name,
      profile,
      kind,
      profileVersion: digest(JSON.stringify(profile)),
      savedCartOnHold: !!db
        .prepare("SELECT 1 FROM city_carts WHERE owner=? AND city=?")
        .get(req.uid, profile.city),
      sharing: !!invite && invite_expires > Date.now(),
    });
  });
  app.put("/api/me", (req, res) =>
    res.json(atomic(db, () => updateProfile(db, req.uid, req.body))),
  );
}
