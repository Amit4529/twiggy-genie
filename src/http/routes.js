import { z } from "zod";
import { tools } from "../mcp/tools.js";
import { addition } from "../mcp/types.js";
import { commerce } from "../commerce.js";
import { invite, shared } from "../groups.js";
import { check } from "../errors.js";
import { history } from "../lifecycle.js";
import { identify, digest } from "../auth.js";
import { user } from "../db.js";
export function routes(app, db) {
  app.post("/api/tools/:name", (req, res) => {
    const name = req.params.name;
    check(Object.hasOwn(tools, name), "TOOL", "Unknown action.", 404);
    const args = tools[name].inputSchema.parse(req.body);
    res.json(commerce(db, req.uid, name, args));
  });
  app.post("/api/invites", (req, res) => res.json(invite(db, req.uid)));
  app.delete("/api/invites", (req, res) => res.json(invite(db, req.uid, true)));
  app.get("/api/group/:code", (req, res) =>
    res.json(
      shared(db, req.uid, req.params.code, null, req.query.summary === "1"),
    ),
  );
  app.post("/api/group/:code", (req, res) =>
    res.json(
      shared(
        db,
        req.uid,
        req.params.code,
        addition
          .omit({ revision: true, restaurant_id: true, guard: true })
          .parse(req.body),
      ),
    ),
  );
  app.get("/api/events", (req, res) => {
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    let last;
    function push() {
      try {
        identify(db, req.token);
        const account = user(db, req.uid);
        const changes = JSON.stringify({
          profileVersion: digest(JSON.stringify(account.profile)),
          revision: account.revision,
          orders: history(db, req.uid).map(({ order_id, status }) => ({
            order_id,
            status,
          })),
        });
        res.write(
          last === changes ? ": ping\n\n" : "data: " + changes + "\n\n",
        );
        last = changes;
      } catch {
        res.end();
      }
    }
    const timer = setInterval(push, 2000);
    res.on("close", () => clearInterval(timer));
    push();
  });
}
