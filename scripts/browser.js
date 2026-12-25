import { chromium } from "playwright";
import { launch } from "../tests/harness.js";
import { chat } from "../src/http/chat.js";
import assert from "node:assert/strict";
process.env.STREAM_DELAY = "0";
const h = await launch(chat);
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
const failures = [];
const page = async (width = 1280) => {
  const p = await browser.newPage({
    viewport: { width, height: 820 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => failures.push(e.message));
  return p;
};
try {
  const p = await page();
  await p.goto(h.base);
  await p.locator('[data-menu="R001"]').click();
  await p.locator('[data-plus="D0009"]').click();
  await p.locator('.foot [data-action="cart"]').click();
  await p.locator('[data-action="invite"]').click();
  const link = await p.getByLabel("Invite link").inputValue();
  await p.locator('[data-action="close"]').click();
  await p.locator('header [data-action="cart"]').click();
  await p.locator('[data-action="preview"]').click();
  const guest = await page(390);
  await guest.goto(link);
  await guest.locator("[data-share]").first().waitFor();
  const affordable = await guest
    .locator(".dish")
    .evaluateAll(
      (items) =>
        items
          .find(
            (el) =>
              Number(el.querySelector("strong").textContent.slice(1)) <= 272,
          )
          ?.querySelector("button").dataset.share,
    );
  assert.ok(affordable);
  await guest.locator('[data-share="' + affordable + '"]').click();
  await guest.getByText("Added to the shared cart").waitFor();
  await p.locator('[data-action="preview"]').waitFor();
  await p.locator('[data-action="preview"]').click();
  await p.locator('[data-action="confirm"]').click();
  await p.locator(".ticket").waitFor();
  await p.locator("[data-cancel]").first().click();
  await p.locator(".status", { hasText: "CANCELLED" }).waitFor();
  console.log(
    "Desktop menu, group cart, invalidation, checkout, cancellation passed",
  );
  const m = await page(390);
  await m.goto(h.base);
  await m.locator(".card").first().waitFor();
  assert.equal(
    await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
  );
  await m.locator("#hero-form input").fill("order of Chaumin under 200");
  await m.locator("#hero-form input").press("Enter");
  await m.getByText(/chow mein under ₹200.*cart is unchanged/i).waitFor();
  assert.equal(await m.locator("#count").textContent(), "0");
  assert.equal(await m.locator("[data-ask=yes]").count(), 0);
  assert.equal(await m.locator(".receipt").count(), 0);
  await m.locator("[data-action=close]").click();
  console.log("Unmatched chow mein left the mobile cart empty");
  await m.locator("#hero-form input").fill("order a veg dosa under 300");
  await m.locator("#hero-form input").press("Enter");
  await m.locator("[data-ask=yes]").click();
  await m
    .getByText(/Placed your order/)
    .first()
    .waitFor();
  await m.locator("[data-action=close]").click();
  await m.locator("header .location").click();
  await m.locator("[name=city]").selectOption("Mumbai");
  await m.locator("[name=diet]").selectOption("jain");
  await m.locator("#profile-form .primary").click();
  await m.locator("#city", { hasText: "Mumbai" }).waitFor();
  console.log("Mobile chat, confirmation, profile passed");
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
  await h.close();
}
