import express from "express";
import helmet from "helmet";
import { accounts } from "./accounts.js";
import { routes } from "./routes.js";
import { mcpEndpoint } from "../mcp/server.js";
import { check, publicError } from "../errors.js";
export function build(db, agent) {
  const app = express();
  if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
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
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    if (origin)
      check(
        [
          process.env.PUBLIC_ORIGIN,
          "http://" + req.get("host"),
          "https://" + req.get("host"),
          process.env.INSPECTOR_ORIGIN,
        ].includes(origin),
        "ORIGIN",
        "Origin not allowed.",
        403,
      );
    next();
  });
  app.use(express.json({ limit: "32kb" }));
  app.get("/health", (_, res) => res.json({ ok: true }));
  accounts(app, db);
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
    if (err.status === 401) res.set("WWW-Authenticate", "Bearer");
    res
      .status(err.status ?? (err.name === "ZodError" ? 400 : 500))
      .json(publicError(err));
  });
  return app;
}
