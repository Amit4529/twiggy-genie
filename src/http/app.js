import express from "express";
import helmet from "helmet";
import { accounts } from "./accounts.js";
import { routes } from "./routes.js";
import { mcpEndpoint } from "../mcp/server.js";
import { oauthRoutes } from "../mcp/oauth.js";
import { connectionRoutes } from "./connections.js";
import { check, publicError } from "../errors.js";
import { fileURLToPath } from "node:url";
export function build(db, agent) {
  const app = express();
  if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
  // The Hub uses a third-party iframe. Only this static launcher may be
  // embedded there. Login, microphone access and checkout stay first-party.
  if (process.env.HF_SPACE_HOST || process.env.SPACE_HOST) {
    app.get(["/", "/index.html"], (req, res, next) => {
      res.vary("Sec-Fetch-Dest");
      if (req.get("Sec-Fetch-Dest") !== "iframe") return next();
      res.set({
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors https://huggingface.co; base-uri 'none'; form-action 'none'",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      });
      res.sendFile(fileURLToPath(new URL("./space.html", import.meta.url)));
    });
  }
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "upgrade-insecure-requests": null,
          "script-src": ["'self'"],
          "connect-src": ["'self'"],
        },
      },
    }),
  );
  app.use(
    "/assets",
    express.static("dist/assets", { immutable: true, maxAge: "1y" }),
  );
  app.use(express.static("dist"));
  oauthRoutes(app, db);
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    if (origin)
      check(
        (process.env.PUBLIC_ORIGIN
          ? [process.env.PUBLIC_ORIGIN]
          : ["http://" + req.get("host"), "https://" + req.get("host")]
        ).includes(origin) ||
          (req.path === "/mcp" && origin === process.env.INSPECTOR_ORIGIN),
        "ORIGIN",
        "Origin not allowed.",
        403,
      );
    next();
  });
  app.use(express.json({ limit: "32kb" }));
  // Frequent platform liveness probes should not keep a sleeping database awake.
  app.get("/live", (_, res) => res.json({ ok: true }));
  app.get("/health", async (_, res) => {
    try {
      const row = await db.get(
        "SELECT version FROM schema_versions WHERE version=1",
      );
      if (!row) return res.status(503).json({ ok: false });
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });
  accounts(app, db);
  connectionRoutes(app, db);
  routes(app, db);
  app.post("/mcp", mcpEndpoint(db));
  app.all("/mcp", (_, res) => res.set("Allow", "POST").sendStatus(405));
  if (agent) {
    const handler = agent(db);
    app.get("/api/genie", handler.info);
    app.post("/api/chat", handler);
    app.delete("/api/conversation", handler.clear);
  }
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.status === 401)
      res.set(
        "WWW-Authenticate",
        req.path.toLowerCase().startsWith("/mcp")
          ? 'Bearer resource_metadata="' +
              req.mcpOrigin +
              '/.well-known/oauth-protected-resource/mcp", scope="twiggy.read twiggy.order"'
          : "Bearer",
      );
    res
      .status(err.status ?? (err.name === "ZodError" ? 400 : 500))
      .json(publicError(err));
  });
  return app;
}
