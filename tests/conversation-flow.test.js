import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.js";
import { answer, withModel } from "./model-fixture.js";
import { chat } from "../src/http/chat.js";
import { message } from "./request.js";
process.env.STREAM_DELAY = "0";
process.env.STAGE_MS = "60000";
const start = "im craving something sweet but not too sweet under 300rs";
const follow = "no something else like cake or any other thig";
const sweet = /jamun|brownie|chikki|custard|rasmalai/i;
function checkCards(result, seen, pattern, cap) {
  assert.equal(result.kind, "options", result.text);
  assert.ok(result.options?.length, result.text);
  assert.ok(
    !result.tools.some((t) => /cart$|order$/.test(t) && t !== "view_cart"),
  );
  for (const d of result.options) {
    assert.match(d.name, pattern);
    assert.ok(!seen.has(d.id));
    assert.ok(d.price * (d.portions ?? 1) <= cap);
    seen.add(d.id);
  }
}
test("Sweets, unavailable cake and more suggestions keep the category, the strict cap and allergies", async (t) => {
  const { say, requests, tool } = await withModel(
    t,
    [answer({ dish: "chicken" })],
    { diet: "nonveg", allergens: ["peanut"], budget: 500 },
  );
  const seen = new Set();
  for (const q of [
    start,
    follow,
    "Show alternatives",
    "anything else under 180rs?",
  ]) {
    const r = await say(q);
    if (q === start) assert.match(r.text, /sweetness/);
    if (q === follow) assert.match(r.text, /couldn’t find cake/);
    checkCards(r, seen, sweet, q.includes("180") ? 179 : 299);
    assert.ok(r.options.every((d) => !d.allergens.includes("peanut")));
  }
  assert.equal(requests.length, 0);
  assert.equal((await tool("view_cart")).total, 0);
  assert.match(
    (await say("show sugar-free alternatives")).text,
    /can’t verify/,
  );
});
test("Multiple dishes get separate searches, unavailable food is named and no existing cart is silently replaced", async (t) => {
  const { say, tool } = await withModel(t, [answer({ dish: "dosa noodles" })], {
    diet: "nonveg",
    budget: 500,
  });
  const original = (await say("order dosa")).preview;
  assert.equal(original.total, 272);
  const seen = new Set();
  let r;
  for (const q of ["dosa, pizza and noodles", "Show alternatives"]) {
    r = await say(q);
    checkCards(r, seen, /dosa|noodles/i, 500);
    assert.match(r.text, /pizza/);
    assert.doesNotMatch(r.text, /dosa noodles/);
    for (const re of [/dosa/i, /noodles/i])
      assert.ok(r.options.some((d) => re.test(d.name)));
    assert.equal((await tool("view_cart")).total, 272);
  }
  const idx = r.options.findIndex((d) => /noodles/i.test(d.name));
  assert.equal((await say("add " + (idx + 1))).kind, "switch");
  assert.equal((await tool("view_cart")).total, 272);
  assert.equal((await tool("list_orders")).orders.length, 0);
});
test("A follow-up never promises empty picks or abandons an unavailable category", async (t) => {
  const { say } = await withModel(t, [], { city: "Mumbai", budget: 500 });
  const absent = await say("show me sweets");
  assert.match(absent.text, /dessert/i);
  const repeat = await say("Show alternatives");
  assert.ok(!repeat.options);
  assert.doesNotMatch(repeat.text, /here are|choose a dish/i);
  assert.match(repeat.text, /dessert/i);
  const other = await say("Show other cuisines");
  assert.ok(other.options?.length);
});
test("Status questions read each real stage and estimate without a model holding reply", async (t) => {
  const { say, h, requests, tool } = await withModel(t, [
    answer({ intent: "social", reply: "Let me check on that for you!" }),
  ]);
  assert.match((await say("wheres my order")).text, /No order/);
  await say("order dosa");
  const { order } = await say("yes");
  const turns = [
    ["wheres my order", /placed/i],
    ["whats the eta and status of my order", /accepted/i],
    ["where’s my order?", /preparing/i],
    ["mera order kab aayega?", /out for delivery/i],
    ["is my order delivered?", /delivered/i],
  ];
  for (const [index, [query, expect]] of turns.entries()) {
    await h.db.run(
      "UPDATE orders SET placed=$1 WHERE id=$2",
      Date.now() - index * 60000,
      order.order_id,
    );
    const r = await say(query);
    assert.match(r.text, expect);
    assert.ok(r.text.includes(order.order_id.slice(0, 8)));
    assert.ok(
      r.tools.includes("track_order") && r.tools.includes("list_orders"),
    );
    assert.equal(r.text.includes(order.eta_minutes + " min"), index < 4);
    assert.equal(
      r.order.status,
      (await tool("track_order", { order_id: order.order_id })).status,
    );
  }
  assert.equal(requests.length, 0);
});
test("History and a read-only search survive server restarts. No checkout controls or tokens are archived", async (t) => {
  let h = await launch(chat);
  t.after(() => h.close());
  const cookie = (await h.post("/api/session", {})).headers
    .get("set-cookie")
    .split(";")[0];
  const token = cookie.split("=")[1];
  const say = (q) => message(h, token, q);
  const archive = async () =>
    (await fetch(h.base + "/api/conversation", { headers: { cookie } })).json();
  const first = await say(start);
  const seen = new Set(first.options.map((d) => d.id));
  const oldSchema = h.db.schema;
  await h.close(true);
  h = await launch(chat, oldSchema);
  const second = await say("show alternatives");
  checkCards(second, seen, sweet, 299);
  const choices = await archive();
  assert.equal(choices[1].options[0].name, first.options[0].name);
  assert.equal(choices[3].options[0].name, second.options[0].name);
  assert.equal((await say("add first")).kind, "preview");
  const rows = await archive();
  assert.ok(
    rows.every(
      (row) => row.archived && !row.reviewId && !row.preview && !row.prompts,
    ),
  );
  assert.doesNotMatch(
    JSON.stringify(rows),
    /confirmation_id|search_context|profile_key/,
  );
  await h.close(true);
  h = await launch(chat, oldSchema);
  assert.notEqual((await say("yes")).kind, "ordered");
  assert.equal((await h.db.get("SELECT count(*) n FROM orders")).n, 0);
  const clear = await fetch(h.base + "/api/conversation", {
    method: "DELETE",
    headers: { cookie },
  });
  assert.ok(clear.ok);
  assert.equal((await say("show alternatives")).kind, "clarify");
});
