import assert from "node:assert/strict";
import { chromium } from "playwright";
import { launch } from "../tests/harness.js";
import { chat } from "../src/http/chat.js";
import { cities } from "../src/geo.js";

process.env.STREAM_DELAY = "0";
let inference = 0;
const h = await launch((db) =>
  chat(db, {
    configured: () => true,
    interpret: async () => {
      inference++;
      return {
        source: "groq",
        plan: { intent: "social", reply: "Sure, I’ll help you with that!" },
      };
    },
  }),
);
const errors = [];
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
try {
  for (const width of [1366, 390]) {
    const p = await browser.newPage({
      viewport: { width, height: width > 600 ? 915 : 844 },
    });
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (r) => {
      if (r.status() >= 400) errors.push(r.url());
    });
    const close = () => p.locator(".top [data-action=close]").click();
    const count = async (n) =>
      p
        .locator("#count")
        .filter({ hasText: new RegExp("^" + n + "$") })
        .waitFor({ state: "attached" });
    const capture = async (label) => {
      if (process.env.SAVE_SCREENS === "1")
        await p.screenshot({
          path: `.local/${label}-${width}.png`,
          animations: "disabled",
        });
    };
    await p.goto(h.base);
    await p.locator("[data-menu=R049]").click();
    await p.locator("[data-plus=D1216]").click();
    await p.locator(".foot [data-action=cart]").waitFor();
    await close();
    const move = async (city, hold = false) => {
      await p.locator("header .location").click();
      const form = p.locator("#profile-form");
      await form.locator("select[name=city]").selectOption(city);
      assert.equal(
        await form.locator("[name=address]").inputValue(),
        city + " centre",
      );
      for (const [i, field] of ["lat", "lng"].entries())
        assert.equal(
          Number(await form.locator("[name=" + field + "]").inputValue()),
          cities[city][i],
        );
      if ((await p.locator("#count").textContent()) === "1")
        assert.match(
          await form.locator("#city-note").innerText(),
          /cart will be saved/,
        );
      await form.locator("[name=budget]").fill(hold ? "150" : "500");
      const response = p.waitForResponse(
        (r) => r.url().endsWith("/api/me") && r.request().method() === "PUT",
      );
      await form.locator(".primary").click();
      assert.equal((await response).status(), 200);
      await p.locator("#city").filter({ hasText: city }).waitFor();
      await p.locator(".card").first().waitFor();
    };
    await move("Mumbai");
    await count(0);
    assert.equal(await p.locator(".card").count(), 20);
    assert.match(
      await p.locator("#kitchen-count").innerText(),
      /Mumbai · 18 open · 20 restaurants/,
    );
    assert.equal(await p.locator(".card:not(.closed)").count(), 18);
    await p.locator("#browse").scrollIntoViewIfNeeded();
    await capture("mumbai");
    await p.locator(".card.closed").first().click();
    await p.locator("#menu-search").waitFor();
    assert.equal(await p.locator("#dishes [data-plus]").count(), 0);
    await close();
    await p.locator(".card:not(.closed)").first().click();
    await p
      .locator(".dish")
      .filter({ hasText: /₹[1-4]\d\d\b|₹\d\d\b/ })
      .locator("[data-plus]")
      .first()
      .click();
    await p.locator(".foot [data-action=cart]").waitFor();
    await close();
    await move("Bengaluru", true);
    await count(0);
    await p.locator("#saved-cart-note").waitFor();
    await move("Mumbai");
    await count(1);
    await move("Bengaluru");
    await count(1);
    await p.locator("#dock .mini-cart").click();
    assert.match(await p.locator(".receipt").innerText(), /Kadai Paneer/);
    await close();
    const last = p.locator(".bot").last();
    async function say(text, form = "#chat-form") {
      const input = p.locator(form + " input");
      await input.fill(text);
      await input.press("Enter");
      await p.locator(".user").filter({ hasText: text }).last().waitFor();
      await p.locator("#chat-form button[aria-label=Send]:enabled").waitFor();
    }
    await say("order chilli paneer", "#hero-form");
    await last.getByRole("button", { name: "Replace cart" }).waitFor();
    await say("ok order it");
    const checkReceipt = async () => {
      await last.locator("[data-ask=yes]").waitFor();
      const text = await last.locator(".receipt").innerText();
      for (const term of [
        "Dragon Hub 67",
        "Chilli Paneer",
        "₹409",
        "Bengaluru centre",
        "minutes",
      ])
        assert.ok(text.includes(term), text);
      assert.ok(!text.includes("Kadai"));
      assert.ok(
        await p
          .locator(".body")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      assert.ok(
        await p
          .locator(".foot [data-action=cart]")
          .innerText()
          .then((t) => t.includes("409")),
      );
    };
    await checkReceipt();
    await capture("chilli-preview");
    await say("did you order for me");
    await checkReceipt();
    assert.match(await last.innerText(), /hasn’t been ordered/);
    assert.doesNotMatch(await last.innerText(), /\p{Script=Devanagari}/u);
    await capture("chilli-status");
    const orders = async () =>
      (
        await (
          await p.request.post(h.base + "/api/tools/list_orders", { data: {} })
        ).json()
      ).orders;
    assert.equal((await orders()).length, 0);
    await last.locator("[data-ask=yes]").click();
    await p
      .getByText(/Placed your order/)
      .first()
      .waitFor();
    await count(0);
    await say("did you order it?");
    assert.match(await last.innerText(), /latest order.*Dragon Hub 67/);
    assert.equal((await orders()).length, 1);
    assert.equal(inference, 0);
    if (width === 1366) {
      // Device B changes the shared profile without using the tab broadcast.
      const response = await p.request.put(h.base + "/api/me", {
        data: { city: "Mumbai", budget: 500, diet: "nonveg" },
      });
      assert.ok(response.ok());
      await p.locator("#city").filter({ hasText: "Mumbai" }).waitFor();
      await p.locator(".card").first().waitFor();
      await count(1);
      assert.equal(await p.locator("[data-menu=R049]").count(), 0);
    }
    await p.close();
    // Open a fresh guest session so the prior cart and past orders cannot affect Delhi.
    const guest = await browser.newPage({
      viewport: { width, height: width > 600 ? 915 : 844 },
    });
    guest.setDefaultTimeout(10000);
    guest.on("pageerror", (e) => errors.push(e.message));
    await guest.goto(h.base);
    await guest.locator(".card").first().waitFor();
    const profile = await guest.request.put(h.base + "/api/me", {
      data: { city: "Delhi", diet: "veg", allergens: ["egg"], budget: 500 },
    });
    assert.ok(profile.ok());
    async function tool(name, data = {}) {
      const res = await guest.request.post(h.base + "/api/tools/" + name, {
        data,
      });
      assert.ok(res.ok());
      return res.json();
    }
    const original = await tool("add_to_cart", { dish_id: "D0362" });
    assert.equal(original.total, 395);
    await guest.reload();
    await guest.locator("#city").filter({ hasText: "Delhi" }).waitFor();
    const request =
      "hey Jini I am hungry I am thinking to eat some spicy can you order for me";
    const bot = guest.locator(".bot").last();
    const ask = async (selector) => {
      const input = guest.locator(selector + " input");
      await input.fill(request);
      await input.press("Enter");
      const cards = bot
        .locator("button.choice")
        .filter({ hasText: "Review replacement" });
      await cards.first().waitFor();
      assert.equal(await cards.count(), 3);
      assert.match(await bot.innerText(), /₹395.*₹105.*₹500/);
      assert.ok(
        await guest
          .locator(".body")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      const item = cards.first();
      const pick = (await item.innerText()).split("\n")[0].trim();
      await item.click();
      await bot.getByRole("button", { name: "Replace cart" }).waitFor();
      assert.deepEqual(await tool("view_cart"), original);
      return pick;
    };
    await ask("#hero-form");
    await bot.getByRole("button", { name: "Keep cart" }).click();
    await bot.getByText(/unchanged/).waitFor();
    assert.deepEqual(await tool("view_cart"), original);
    const picked = await ask("#chat-form");
    await bot.getByRole("button", { name: "Replace cart" }).click();
    await bot.locator("[data-ask=yes]").waitFor();
    assert.ok((await bot.locator(".receipt").innerText()).includes(picked));
    assert.equal((await tool("list_orders")).orders.length, 0);
    assert.equal(inference, 0);
    await guest.close();
    const diner = await browser.newPage({
      viewport: { width, height: width > 600 ? 915 : 844 },
    });
    diner.setDefaultTimeout(9000);
    diner.on("pageerror", (e) => errors.push(e.message));
    await diner.goto(h.base);
    await diner.locator(".card").first().waitFor();
    assert.ok(
      (
        await diner.request.put(h.base + "/api/me", {
          data: { city: "Pune", diet: "veg", budget: 400 },
        })
      ).ok(),
    );
    await diner.reload();
    await diner.locator("#city").filter({ hasText: "Pune" }).waitFor();
    const response = diner.locator(".bot").last();
    const tap = async (text) =>
      response.getByRole("button", { name: text, exact: true }).click();
    const entry = diner.locator("#hero-form input");
    await entry.fill("order 10 paneer biryanis for the office");
    await entry.press("Enter");
    await tap("Change my budget to ₹920");
    const saved = async () =>
      (await (await diner.request.get(h.base + "/api/me")).json()).profile
        .budget;
    assert.equal(await saved(), 400);
    await tap("Confirm budget ₹920");
    await tap("Show alternatives");
    assert.equal(await saved(), 920);
    const first = response.locator("button.choice").first();
    await first.waitFor();
    assert.match(await first.innerText(), /10 ×/);
    assert.match(await first.innerText(), /₹920/);
    await first.click();
    await response.locator(".receipt").waitFor();
    assert.match(await response.locator(".receipt").innerText(), /₹920/);
    assert.equal(
      (
        await (
          await diner.request.post(h.base + "/api/tools/list_orders", {
            data: {},
          })
        ).json()
      ).orders.length,
      0,
    );
    assert.ok(
      await diner
        .locator(".body")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    await diner.close();
    console.log(
      width,
      "px passed. Separate budget approval and alternative preview.",
    );
    console.log(
      width,
      "px passed. Delhi alternatives, decline, replacement and separate checkout.",
    );
    console.log(
      width,
      "px passed. City changes, held cart, restaurant switch, preview, order lookup and one confirmed order.",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await h.close();
}
