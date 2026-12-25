import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { chromium } from "playwright";
import { launch } from "../tests/harness.js";
import { chat } from "../src/http/chat.js";
import { cities } from "../src/geo.js";
import { restaurants } from "../src/seed.js";
import { meal } from "../src/agent/context.js";
process.env.STREAM_DELAY = "0";
process.env.STAGE_MS = "2600";
const h = await launch(chat);
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
const p = await browser.newPage({ viewport: { width: 1366, height: 870 } });
const errors = [];
const visited = new Set();
p.on("pageerror", (e) => errors.push(e.message));
p.on("response", (response) => {
  if (
    response.status() >= 400 &&
    !response.url().includes("/api/group/") &&
    !response.url().endsWith("/api/tools/view_cart")
  )
    errors.push([response.url(), response.status()]);
});
p.setDefaultTimeout(6000);
const close = () => p.locator(".top [data-action=close]").click();
const ask = async (text) => {
  await p.locator("#hero-form input").fill(text);
  await p.locator("#hero-form input").press("Enter");
};
const resize = async (width) => {
  await p.setViewportSize({ width, height: 840 });
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "Page overflow at " + width,
  );
};
const checkDialog = async () => {
  assert.ok(
    await p
      .locator("#panel")
      .evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().width <= window.innerWidth + 1,
      ),
    "Dialog overflow",
  );
};
try {
  for (const f of [
    ...(existsSync("README.md") ? ["README.md"] : []),
    "ARCHITECTURE.md",
    "docs/release.md",
    "docs/catalogue.md",
    "docs/assistants.md",
    "docs/backend-audit.md",
    "docs/verification.md",
  ]) {
    for (const [, link] of readFileSync(f, "utf8").matchAll(/\]\(([^)]+)\)/g)) {
      if (!/^https?:/.test(link))
        assert.ok(existsSync(resolve(dirname(f), link.split("#")[0])), link);
    }
  }
  await p.goto(h.base);
  await p.locator(".card").first().waitFor();
  await p.evaluate(() => document.fonts.ready);
  const assets = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll("script[src],link[href],img[src],a[href]"),
      (el) => el.href || el.src,
    ),
  );
  for (const url of new Set(assets))
    assert.ok((await p.request.get(url)).ok(), url);
  for (const width of [320, 360, 390, 600, 768, 1024, 1366, 1920]) {
    await resize(width);
    for (const selector of [
      "#avatar",
      "header .location",
      "header [data-action=orders]",
      "header [data-action=cart]",
      "button.genie",
    ]) {
      await p.locator(selector).click();
      await checkDialog();
      await close();
    }
  }
  console.log(
    "Navigation, linked assets and five dialogs at eight viewport widths passed.",
  );
  if (!process.argv.includes("--quick")) {
    for (const [city] of Object.entries(cities)) {
      const profile = { city, diet: "nonveg", budget: 50000 };
      const update = await p.request.put(h.base + "/api/me", { data: profile });
      assert.ok(update.ok());
      await p.goto(h.base);
      await p.locator(".card").first().waitFor();
      assert.equal(await p.locator("#city").textContent(), city);
      const expected = restaurants.filter((r) => r.city === city);
      assert.equal(await p.locator(".card").count(), expected.length);
      for (const r of expected) {
        await p.locator('[data-menu="' + r.id + '"]').click();
        await p.locator("#menu-search").waitFor();
        assert.equal(await p.locator("#panel-title").textContent(), r.name);
        assert.equal(await p.locator("#dishes .dish").count(), 25, r.name);
        assert.equal(
          await p.locator("#dishes [data-plus]").count(),
          r.is_open ? 25 : 0,
          r.name,
        );
        await close();
        visited.add(r.id);
      }
      console.log(city, expected.length, "menus checked.");
    }
    assert.equal(visited.size, 120);
  }
  const reset = await p.request.put(h.base + "/api/me", {
    data: { city: "Bengaluru", diet: "nonveg", budget: 1000 },
  });
  assert.ok(reset.ok());
  await p.goto(h.base);
  await p.locator(".card").first().waitFor();
  await p.locator("#search").fill("zzmissingzz");
  await p.getByText("No matching kitchens").waitFor();
  await p.locator("[data-action=reset]").click();
  await p.locator(".card").first().waitFor();
  await p.locator("[data-action=filters]").click();
  await p.locator("[name=cuisine]").selectOption("South Indian");
  await p.locator("[name=max_price]").fill("300");
  await p.locator("#filters-form .primary").click();
  await p.locator(".card").first().waitFor();
  await p.waitForFunction(() =>
    [...document.querySelectorAll(".card")].every((c) =>
      c.textContent.includes("South Indian"),
    ),
  );
  await p.locator("[data-action=filters]").click();
  await p.locator("[data-action=reset]").click();
  const labels = await p
    .locator("[data-category]")
    .evaluateAll((cards) => cards.map((c) => c.dataset.category));
  assert.ok(labels.length >= 5);
  for (const label of labels) {
    await p.locator('[data-category="' + label + '"]').click();
    await p.getByText("Results for “" + label + "”").waitFor();
    assert.ok(await p.locator(".card").count(), label);
  }
  await p.locator(".card:not(.closed)").first().click();
  await p.locator("#menu-search").fill("doesnotexist");
  await p.getByText("No dishes match this search.").waitFor();
  await close();
  await p.goto(h.base + "/#join=" + "a".repeat(32));
  await p.getByText(/invitation is no longer active/i).waitFor();
  await close();
  assert.ok((await p.locator(".card").count()) > 0);
  await p.goto(h.base + "/#join=bad");
  await p.getByText("Invalid invitation.").waitFor();
  await p.goto(h.base);
  await p.locator(".card").first().waitFor();
  const period = meal().name.split(" ")[0];
  assert.match(
    await p.locator("#recommend .text-link").textContent(),
    new RegExp(period),
  );
  await p.locator("#recommend .text-link").click();
  await p.locator(".choice").first().waitFor();
  await close();
  console.log(
    "Search, price, cuisine, reset, menu filter, time suggestions and broken invitation recovery passed.",
  );
  await resize(390);
  await p.evaluate(() => {
    Object.defineProperty(window, "SpeechRecognition", {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(window, "webkitSpeechRecognition", {
      value: undefined,
      configurable: true,
    });
  });
  await p.locator("#hero-form [data-action=mic]").click();
  await p.getByText(/Voice input is unavailable/).waitFor();
  await p.evaluate(() => {
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      value: class {
        start() {
          window.listener = this;
          this.onstart();
        }
      },
    });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel() {},
        speak(phrase) {
          window.lastSpoken = phrase.text;
        },
      },
    });
  });
  await p.locator("#hero-form [data-action=mic]").click();
  await p.evaluate(() => window.listener.onerror({ error: "not-allowed" }));
  await p.getByText(/Microphone access is blocked/).waitFor();
  await p.locator("#hero-form [data-action=mic]").click();
  await p.evaluate(() => {
    const recognition = window.listener;
    const phrase = { results: [[{ transcript: "bhai ek dosa mangwa de" }]] };
    recognition.onresult(phrase);
    recognition.onresult(phrase);
  });
  await p.locator("[data-ask=yes]").waitFor();
  assert.equal(await p.locator("#count").textContent(), "1");
  assert.match(
    await p.evaluate(() => window.lastSpoken),
    /Dosa.*Place this order/i,
  );
  assert.equal(
    await p
      .locator(".user")
      .filter({ hasText: "bhai ek dosa mangwa de" })
      .count(),
    1,
  );
  await p.locator("[data-action=sound]").click();
  await p.locator("[data-ask=yes]").click();
  await p
    .getByText(/Placed your order/)
    .first()
    .waitFor();
  console.log(
    "Voice API fixtures passed for unsupported, denied, duplicate result, Hinglish, read-aloud, mute and consent.",
  );
  for (const status of [
    "accepted",
    "preparing",
    "out for delivery",
    "delivered",
  ]) {
    await p
      .locator(".event")
      .filter({ hasText: new RegExp("· " + status + "$") })
      .first()
      .waitFor({ timeout: 8500 });
  }
  await close();
  await p.locator("header [data-action=orders]").click();
  await p.locator(".ticket .status").filter({ hasText: "DELIVERED" }).waitFor();
  assert.equal(await p.locator("[data-cancel]").count(), 0);
  await close();
  await ask("my usual");
  const usual = p.locator('.bot button.choice[data-ask="add 1"]');
  await usual.waitFor();
  assert.match(await usual.innerText(), /Dosa/i);
  assert.equal(await p.locator(".past-choice[data-ask]").count(), 0);
  await close();
  const info = await p.request.post(h.base + "/api/tools/add_to_cart", {
    data: { dish_id: "D0001" },
  });
  assert.ok(info.ok());
  await h.db.run("UPDATE restaurants SET is_open=0 WHERE id='R001'");
  await p.reload();
  await p.locator("#count").filter({ hasText: "!" }).waitFor();
  await p.locator("header [data-action=cart]").click();
  await p.getByText("Clear unavailable cart").click();
  await p.getByText("Ready when you are").waitFor();
  await close();
  for (const dish_id of ["D1216", "D1201"]) {
    const add = await p.request.post(h.base + "/api/tools/add_to_cart", {
      data: { dish_id },
    });
    assert.ok(add.ok(), await add.text());
  }
  await h.db.run("DELETE FROM dishes WHERE id='D1216'");
  await p.reload();
  await p.locator("#count").filter({ hasText: "2" }).waitFor();
  await p.locator("header [data-action=cart]").click();
  await p.locator("[data-unavailable=D1216]").click();
  await p.locator("#panel [data-action=preview]").click();
  await p.locator("#panel [data-action=confirm]").waitFor();
  assert.match(await p.locator("#panel").innerText(), /Jeera Rice/);
  assert.equal(await p.locator("[data-unavailable]").count(), 0);
  console.log(
    "Deleted menu line removed in Chrome. The remaining item can be previewed.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Delivery events through DELIVERED, order memory and unavailable-cart recovery passed.",
  );
} finally {
  await browser.close();
  await h.close();
}
