import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { connect, callTool } from "../src/mcp/client.js";
test("Streamable HTTP discovery, isolation and single-use checkout", async (t) => {
  const { close, issue, base, post } = await launch();
  t.after(close);
  assert.equal((await post("/mcp", {})).status, 401);
  const a = await connect(base + "/mcp", await issue());
  const b = await connect(base + "/mcp", await issue());
  t.after(() => Promise.all([a.close(), b.close()]));
  const call = (name, args) => callTool(a, name, args);
  const { tools } = await a.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "add_to_cart",
    "cancel_order",
    "edit_cart",
    "get_menu",
    "list_orders",
    "manage_budget",
    "place_order",
    "preview_order",
    "search_restaurants",
    "track_order",
    "view_cart",
  ]);
  assert.ok(tools.every((x) => x.inputSchema && x.outputSchema));
  assert.equal(
    (await call("get_menu", { restaurant_id: "R001" })).dishes[0].id,
    "D0001",
  );
  await assert.rejects(call("add_to_cart", { dish_id: "D0002" }), /diet/);
  await call("add_to_cart", { dish_id: "D0001" });
  assert.equal((await callTool(b, "view_cart")).total, 0);
  const { confirmation_id } = await call("preview_order");
  await assert.rejects(callTool(b, "place_order", { confirmation_id }));
  const results = await Promise.allSettled([
    call("place_order", { confirmation_id }),
    call("place_order", { confirmation_id }),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  const { order_id } = results.find((x) => x.value).value;
  await assert.rejects(callTool(b, "track_order", { order_id }));
  assert.equal((await call("cancel_order", { order_id })).status, "CANCELLED");
});
