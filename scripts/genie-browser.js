import assert from "node:assert/strict";
import { chromium } from "playwright";
import { answer } from "../tests/model-fixture.js";
import { createGroq } from "../src/agent/provider.ts";
import { launch } from "../tests/harness.js";
import { chat } from "../src/http/chat.js";
process.env.STREAM_DELAY = "0";
const fixtures = [
  answer({ dish: "dosa" }),
  answer({ intent: "refine", sort: "cheap" }),
  new Response(null, { status: 429 }),
];
let calls = 0;
const provider = createGroq({
  key: () => "never-send-this-to-the-browser",
  transport: async () => {
    calls++;
    return fixtures.shift();
  },
});
const h = await launch((db) => chat(db, provider));
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(6000);
  await p.goto(h.base);
  await p.locator(".card").first().waitFor();
  const ask = async (text, locator = "#chat-form input") => {
    await p.locator(locator).fill(text);
    await p.locator(locator).press("Enter");
  };
  await ask(
    "I'm in the mood for a crispy South Indian crepe.",
    "#hero-form input",
  );
  await p.getByText("Groq enabled").waitFor();
  const choices = p.locator(".bot").last().locator("button.choice");
  await choices.first().waitFor();
  assert.match(await choices.first().innerText(), /dosa/i);
  assert.equal(await p.locator("#count").innerText(), "0");
  await ask("Is there something cheaper?");
  await p
    .locator(".bot")
    .last()
    .getByText(/lowest prices/)
    .waitFor();
  await choices.first().waitFor();
  assert.match(await choices.first().innerText(), /dosa/i);
  assert.equal(await p.locator(".genie-source.model").count(), 2);
  assert.ok(
    await p.locator(".body").evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  if (process.env.SAVE_SCREENS === "1")
    await p.screenshot({ path: ".local/ai-fixture.png" });
  await choices.first().click();
  await p.locator("[data-ask=yes]").waitFor();
  assert.equal(calls, 2);
  await ask("Show me dosa under 450");
  await p.getByText(/Groq limit reached/).waitFor();
  await p
    .locator(".bot")
    .last()
    .getByText(/my picks|matching|budget/)
    .first()
    .waitFor();
  assert.equal(await p.locator("[data-ask=yes]").count(), 0);
  assert.equal((await h.db.get("SELECT count(*) n FROM orders")).n, 0);
  assert.ok(!(await p.content()).includes("never-send-this-to-the-browser"));
  assert.deepEqual(errors, []);
  console.log(
    "React mobile chat, contextual search, selection, quota fallback and stale buttons passed with a simulated provider.",
  );
} finally {
  await browser.close();
  await h.close();
}
