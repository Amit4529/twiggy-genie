import { z } from "zod";
import { tools } from "../mcp/tools.js";
import { addition } from "../mcp/types.js";
import { commerce } from "../commerce.js";
import { invite, shared } from "../groups.js";
import { check } from "../errors.js";
import { history } from "../lifecycle.js";
import { sessionKey } from "./accounts.js";
import { identify, digest } from "../auth.js";
import { user } from "../db.js";
import { pendingReview } from "../mcp/links.js";
export function routes(app, db) {
  app.post("/api/tools/:name", async (req, res) => {
    const name = req.params.name;
    check(Object.hasOwn(tools, name), "TOOL", "Unknown action.", 404);
    const args = tools[name].inputSchema.parse(req.body);
    res.json(await commerce(db, req.uid, name, args));
  });
  app.post("/api/invites", async (req, res) =>
    res.json(await invite(db, req.uid)),
  );
  app.delete("/api/invites", async (req, res) =>
    res.json(await invite(db, req.uid, true)),
  );
  app.get("/api/group/:code", async (req, res) =>
    res.json(
      await shared(
        db,
        req.uid,
        req.params.code,
        null,
        req.query.summary === "1",
      ),
    ),
  );
  app.post("/api/group/:code", async (req, res) =>
    res.json(
      await shared(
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
    async function push() {
      if (running || res.destroyed) return;
      running = true;
      try {
        await identify(db, req.token);
        const account = await user(db, req.uid);
        const review =
          account.kind === "member" && (await pendingReview(db, req.uid));
        const changes = JSON.stringify({
          sessionKey: sessionKey(req.token),
          review: review && !review.approved ? review.ticket : null,
          profileVersion: digest(JSON.stringify(account.profile)),
          revision: account.revision,
          orders: (await history(db, req.uid)).map(({ order_id, status }) => ({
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
      } finally {
        running = false;
      }
    }
    let running = false;
    const timer = setInterval(push, 2000);
    res.on("close", () => clearInterval(timer));
    push();
  });
}
