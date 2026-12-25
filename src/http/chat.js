import { randomUUID } from "node:crypto";
import { z } from "zod";
import { connect, callTool } from "../mcp/client.js";
import { vocabulary } from "../agent/dish.js";
import { turn } from "../agent/turn.js";
import { restrict } from "../limits.js";
import { atomic, user } from "../db.js";
import { check, publicError } from "../errors.js";
import { remember, previousSearch } from "../account-data.js";
import { digest } from "../auth.js";
export function chat(db, provider) {
  const sessions = new Map();
  const handler = async (req, res) => {
    const { text, conversationId, reviewId } = z
      .strictObject({
        text: z.string().trim().min(1).max(1000),
        conversationId: z.uuid().optional(),
        reviewId: z.uuid().nullable().optional(),
      })
      .parse(req.body);
    const prefix = digest(req.token) + ":";
    const key = prefix + (conversationId ?? "default");
    for (const [k, v] of sessions)
      if (v.until < Date.now() && !v.busy) sessions.delete(k);
    let state = sessions.get(key) ?? {};
    const tabs = [...sessions].filter(([id]) => id.startsWith(prefix));
    check(
      !tabs.some(([, tab]) => tab.busy),
      "BUSY",
      "Wait for Genie to finish.",
      409,
    );
    if (!sessions.has(key) && tabs.length >= 12) {
      const [oldest] = tabs.sort((a, b) => a[1].until - b[1].until);
      sessions.delete(oldest[0]);
    }
    state.until = Date.now() + 1800000;
    state.busy = true;
    sessions.set(key, state);
    res.set({
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    const send = (obj) => res.write(JSON.stringify(obj) + "\n");
    let client,
      saveHistory = false;
    async function archive(result) {
      if (!saveHistory) return;
      saveHistory = false;
      try {
        await remember(db, req.uid, text, result, {
          profileKey: digest(state.profileKey),
          epoch: state.epoch,
          search: state.search,
        });
      } catch {
        // An order may have committed already. Keep the authoritative result.
        result.text += " I couldn’t save this exchange to chat history.";
        console.error("Chat archive write failed");
      }
    }
    try {
      client = await connect(
        "http://127.0.0.1:" + req.socket.localPort + "/mcp",
        req.token,
      );
      const call = async (name, args = {}) => {
        send({ tool: name });
        return callTool(client, name, args);
      };
      const account = await user(db, req.uid);
      const profileKey = JSON.stringify(account.profile);
      if (
        state.profileKey !== profileKey ||
        state.epoch !== account.chat_epoch
      ) {
        const search =
          account.kind === "eval"
            ? undefined
            : await previousSearch(db, req.uid, digest(profileKey));
        state = {
          busy: true,
          until: state.until,
          profileKey,
          epoch: account.chat_epoch,
          search,
        };
        sessions.set(key, state);
      }
      saveHistory = account.kind !== "eval";
      // A manual preview or a second tab can invalidate a receipt even when
      // the cart revision is identical. Don't show its buttons again.
      if (
        state.pending &&
        state.receipt &&
        !(await db.get(
          "SELECT 1 FROM previews WHERE owner=$1 AND id=$2 AND expires>$3",
          req.uid,
          state.pending,
          Date.now(),
        ))
      ) {
        state.receipt.expires_at = 0;
      }
      let engine = "local";
      const infer = async (message, context) => {
        if (!provider?.configured()) return;
        send({ thinking: true });
        const answer = await provider.interpret(message, context);
        engine = answer.source;
        return answer.plan;
      };
      // The web UI echoes a per-question ID only from an active preview.
      // An interrupted stream or a stale tab must ask again. MCP credentials stay private.
      const browserReview =
        Boolean(req.get("origin")) ||
        reviewId !== undefined ||
        state.reviewId !== undefined;
      const reviewed =
        !browserReview || (!!reviewId && reviewId === state.reviewId);
      const result = await turn(
        text,
        account.profile,
        state,
        call,
        account.display_name,
        await vocabulary(db),
        infer,
        reviewed,
        (input) => restrict(db, account, input),
      );
      if (result.kind === "budget_updated") {
        state.profileKey = JSON.stringify({
          ...account.profile,
          budget: result.budget,
        });
        result.profileVersion = digest(state.profileKey);
      }
      if (
        browserReview &&
        (result.preview || result.kind === "switch" || result.kind === "budget")
      )
        result.reviewId = state.reviewId = randomUUID();
      else if (browserReview) state.reviewId = null;
      result.engine = engine;
      await archive(result);
      for (const part of result.text.match(/.{1,22}(?:\s+|$)|\S+\s*/g) ?? []) {
        send({ delta: part });
        if (process.env.STREAM_DELAY !== "0")
          await new Promise((resolve) => setTimeout(resolve, 20));
      }
      send({ result });
    } catch (error) {
      const issue = publicError(error);
      const result = {
        kind: "error",
        text: issue.message,
        code: issue.code,
        ...(["CHANGED", "CONFIRMATION"].includes(issue.code)
          ? { prompts: ["Review cart"] }
          : {}),
      };
      await archive(result);
      send({ result });
    } finally {
      state.busy = false;
      res.end();
      await client?.close();
    }
  };
  handler.info = (_req, res) =>
    res.json({ configured: provider?.configured() ?? false });
  handler.clear = async (req, res) => {
    const prefix = digest(req.token) + ":";
    const conversations = [...sessions].filter(([key]) =>
      key.startsWith(prefix),
    );
    check(
      !conversations.some(([, state]) => state.busy),
      "BUSY",
      "Wait for Genie to finish.",
      409,
    );
    for (const [key, state] of conversations) {
      if (state.pending)
        await db.run(
          "DELETE FROM previews WHERE owner=$1 AND id=$2",
          req.uid,
          state.pending,
        );
      sessions.delete(key);
    }
    await atomic(db, async () => {
      await db.run(
        "UPDATE users SET chat_epoch=chat_epoch+1 WHERE id=$1",
        req.uid,
      );
      await db.run("DELETE FROM conversation WHERE owner=$1", req.uid);
    });
    res.json({ ok: true });
  };
  return handler;
}
