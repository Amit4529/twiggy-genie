import assert from "node:assert/strict";
import { chromium } from "playwright";
import { launch } from "../tests/harness.js";
import { chat } from "../src/http/chat.js";
process.env.STREAM_DELAY = "0";
const h = await launch(chat);
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
const failures = [];
const screenshot = async (p, name) => {
  if (process.env.SAVE_SCREENS === "1")
    await p.screenshot({
      path: ".local/" + name + ".png",
      animations: "disabled",
    });
};
const page = async (width) => {
  const p = await browser.newPage({
    viewport: { width, height: width > 600 ? 915 : 844 },
  });
  p.setDefaultTimeout(6500);
  p.on("pageerror", (e) => failures.push(e.message));
  await p.goto(h.base);
  await p.locator(".card").first().waitFor();
  await p.evaluate(() => document.fonts.ready);
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  return p;
};
const login = async (p, password) => {
  await p.locator("#auth-form [name=email]").fill("riya@example.com");
  await p.locator("#auth-form [name=password]").fill(password);
  await p.locator("#auth-form .primary").click();
};
try {
  const p = await page(1360);
  await screenshot(p, "guest-home");
  await p.locator("[data-save=R049]").click();
  await p.locator("[data-save=R049][aria-pressed=true]").waitFor();
  await p.locator("[data-menu=R049]").click();
  await p.locator("[data-plus=D1216]").click();
  await p.locator('.foot [data-action="cart"]').waitFor();
  await p.locator(".top [data-action=close]").click();
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await screenshot(p, "login");
  await p.locator("[data-action=signup]").click();
  await screenshot(p, "registration");
  assert.equal(await p.locator("[name=keepGuest]").isChecked(), false);
  await p.locator("[name=keepGuest]").check();
  await p.locator("#auth-form [name=name]").fill("Riya");
  // Delay the cart read to catch a signed-in header displaying a placeholder.
  await p.route(
    "**/api/tools/view_cart",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.continue();
    },
    { times: 1 },
  );
  await login(p, "sample-only-987");
  await p.locator("#avatar[data-action=profile]").waitFor();
  assert.equal(await p.locator("#count").textContent(), "1");
  await p.locator("[data-save=R049][aria-pressed=true]").waitFor();
  await screenshot(p, "member-home");
  await p.locator("#hero-form input").fill("hey jenny");
  await p.locator("#hero-form input").press("Enter");
  await p
    .locator(".bot")
    .getByText(/Hi Riya/)
    .waitFor();
  await p
    .locator("#chat-form input")
    .fill("hey genie , can you order idli shambar for m e");
  await p.locator("#chat-form input").press("Enter");
  await p.getByRole("button", { name: "Replace cart" }).waitFor();
  await screenshot(p, "change-restaurant");
  await p.getByRole("button", { name: "Replace cart" }).click();
  await p
    .locator(".receipt")
    .getByText(/Idli Sambar/)
    .first()
    .waitFor();
  assert.equal((await h.db.get("SELECT COUNT(*) n FROM orders")).n, 0);
  await p.locator("[data-ask=yes]").click();
  await p
    .getByText(/Placed your order/)
    .first()
    .waitFor();
  await p.locator(".top [data-action=close]").click();
  await p.locator(".activity").waitFor();
  await p.locator("#avatar").click();
  await p.locator("[data-action=logout]").click();
  await p.locator("#avatar[data-action=login]").waitFor();
  await p.locator(".card").first().waitFor();
  assert.equal(
    await p.locator("[data-save=R049]").getAttribute("aria-pressed"),
    "false",
  );
  const phone = await page(390);
  await screenshot(phone, "guest-phone");
  await phone.locator("#avatar").click();
  await screenshot(phone, "login-phone");
  await login(phone, "definitely-wrong");
  await phone
    .locator("#auth-error")
    .getByText(/Check your email/)
    .waitFor();
  await login(phone, "sample-only-987");
  await phone.locator("#avatar[data-action=profile]").waitFor();
  await phone.locator(".activity").waitFor();
  await phone.locator("[data-action=saved]").click();
  await phone.locator("#title").getByText("Saved restaurants").waitFor();
  await phone.locator("[data-save=R049][aria-pressed=true]").waitFor();
  assert.equal(await phone.locator(".card").count(), 1);
  await screenshot(phone, "member-phone");
  await phone.locator(".genie").click();
  await phone.getByText("hey jenny").waitFor();
  assert.equal(await phone.locator("[data-ask=yes]").count(), 0);
  await phone.locator("[data-action=clearHistory]").click();
  await phone.getByText("hey jenny").waitFor({ state: "detached" });
  assert.deepEqual(failures, []);
  console.log(
    "Opt-in guest cart copy, member sign-in, live cart switch, logout isolation, incorrect password, saved restaurants and cross-device history passed.",
  );
} finally {
  await browser.close();
  await h.close();
}
