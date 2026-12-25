import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { chat } from "../src/http/chat.js";
import { message } from "./request.js";
process.env.STREAM_DELAY = "0";
async function setup(t) {
  const h = await launch(chat);
  t.after(h.close);
  const token = await h.issue();
  const tool = async (name, args = {}) =>
    (await h.post("/api/tools/" + name, args, token)).json();
  return { say: (text) => message(h, token, text), tool };
}
test("A greeting is not a dish and polite idli requests match the menu", async (t) => {
  const { say } = await setup(t);
  for (const greeting of ["hey jenny", "Hey Genie!", "Hello", "Hi, Genie"]) {
    const a = await say(greeting);
    assert.equal(a.kind, "greeting", a.text);
    assert.deepEqual(a.tools, []);
  }
  for (const request of [
    "hey genie , can you order idli shambar for m e",
    "order idli shambhar for me",
    "Hello Genie, could you order idly sambhar?",
  ]) {
    const a = await say(request);
    assert.equal(a.kind, "preview", a.text);
    assert.match(a.preview.items[0].name, /Idli Sambar/);
    await say("clear cart");
  }
});
test("Replacing the ₹184 paneer is a separate decision from placing an order", async (t) => {
  const { say, tool } = await setup(t);
  const original = await tool("add_to_cart", { dish_id: "D1216" });
  const request = "hey genie , can you order idli shambar for m e";
  assert.equal((await say(request)).kind, "switch");
  await say("no");
  assert.deepEqual(await tool("view_cart"), original);
  const proposal = await say(request);
  assert.match(proposal.text, /₹184/);
  assert.match(proposal.text, /Idli Sambar/);
  const switched = await say("yes");
  assert.equal(switched.kind, "preview");
  assert.equal(switched.preview.items.length, 1);
  assert.match(switched.preview.items[0].name, /Idli/);
  assert.deepEqual((await tool("list_orders")).orders, []);
  assert.equal((await say("yes")).kind, "ordered");
});
test("An intervening manual edit invalidates an offered switch", async (t) => {
  const { say, tool } = await setup(t);
  await tool("add_to_cart", { dish_id: "D1216" });
  assert.equal((await say("order idli shambhar for me")).kind, "switch");
  const updated = await tool("add_to_cart", { dish_id: "D1216" });
  assert.equal((await say("replace cart")).kind, "refuse");
  assert.deepEqual(await tool("view_cart"), updated);
});
test("A likely typo can suggest a dish without adding it silently", async (t) => {
  const { say, tool } = await setup(t);
  const a = await say("please order panner under 300");
  assert.equal(a.kind, "options", a.text);
  assert.ok(a.options.every((d) => /paneer/i.test(d.name)));
  assert.equal((await tool("view_cart")).total, 0);
});
test("New menu vocabulary comes from SQL", async (t) => {
  const h = await launch(chat);
  t.after(h.close);
  await h.db.run("UPDATE dishes SET name='Ragi Porridge' WHERE id='D0001'");
  const token = await h.issue();
  const a = await message(
    h,
    token,
    "Hi, can you please order ragi porridge for me?",
  );
  assert.equal(a.kind, "preview", a.text);
  assert.equal(a.preview.items[0].name, "Ragi Porridge");
});
