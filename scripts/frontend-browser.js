import assert from "node:assert/strict";
import { chromium } from "playwright";
import { launch } from "../tests/harness.js";
import { chat } from "../src/http/chat.js";

process.env.STREAM_DELAY = "0";
process.env.STAGE_MS = "60000";
const h = await launch(chat);
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
const requested = process.argv.slice(2);
let failures = 0,
  ran = 0;
const errors = [];
async function page(width = 390, height = 844) {
  const p = await browser.newPage({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(6000);
  p.on("pageerror", (e) => errors.push(e.message));
  return p;
}
const home = async (p) => {
  await p.goto(h.base);
  await p.locator(".card").first().waitFor();
  await p.evaluate(() => document.fonts.ready);
};
const close = (p) => p.locator(".top [data-action=close]").click();
async function ask(p, text, form = "#hero-form") {
  const input = p.locator(form + " input");
  await input.fill(text);
  await input.press("Enter");
}
const tool = async (p, name, data = {}) => {
  const r = await p.request.post(h.base + "/api/tools/" + name, { data });
  assert.ok(r.ok(), name + " " + r.status());
  return r.json();
};
const orderCount = async (p) => (await tool(p, "list_orders")).orders.length;
const openMenu = (p, id = "R049") =>
  p.locator("[data-menu=" + id + "]").click();
const addPaneer = async (p) => {
  await openMenu(p);
  await p.locator("[data-plus=D1216]").click();
  await p.locator(".foot [data-action=cart]").click();
  await p.locator("[data-action=preview]").waitFor();
};
async function hold(p, path) {
  const ready = Promise.withResolvers(),
    release = Promise.withResolvers(),
    done = Promise.withResolvers();
  await p.route(
    "**/api/" + path,
    async (route) => {
      const response = await route.fetch();
      ready.resolve();
      await release.promise;
      await route.fulfill({ response });
      done.resolve();
    },
    { times: 1 },
  );
  return {
    started: ready.promise,
    release: async () => {
      release.resolve();
      await done.promise;
    },
  };
}
async function check(id, title, run) {
  if (requested.length && !requested.includes(String(id))) return;
  ran++;
  const p = await page();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(Error("Browser scenario timed out: " + title)),
        45000,
      );
    });
    await Promise.race([run(p), timeout]);
    assert.deepEqual(errors, []);
    console.log("PASS", id, title);
  } catch (error) {
    failures++;
    console.error("FAIL", id, title, error);
  } finally {
    clearTimeout(timer);
    await Promise.all(browser.contexts().map((c) => c.close()));
    errors.length = 0;
  }
}
try {
  await check(
    1,
    "Delayed chat, hidden consent and late voice result",
    async (p) => {
      // Start with a short screen. Resizing an open chat intentionally scrolls
      // to the latest message on the next frame, racing a manual scroll.
      await p.setViewportSize({ width: 390, height: 450 });
      await home(p);
      const delayed = await hold(p, "chat");
      await ask(p, "Order a dosa");
      await delayed.started;
      await close(p);
      await delayed.release();
      await p.locator(".mini-cart").waitFor();
      assert.equal(await p.locator(".receipt:visible").count(), 0);
      await ask(p, "yes");
      const yes = p.locator("[data-ask=yes]");
      await yes.waitFor();
      await p.locator(".body").evaluate((el) => (el.scrollTop = 0));
      assert.ok(
        await yes.evaluate(
          (el) =>
            el.getBoundingClientRect().top >=
            document.querySelector(".body").getBoundingClientRect().bottom,
        ),
        "The confirmation must be fully below the visible chat before replying",
      );
      const [reply] = await Promise.all([
        p.waitForRequest("**/api/chat"),
        ask(p, "yes", "#chat-form"),
      ]);
      assert.equal(reply.postDataJSON().reviewId, null);
      await p.locator(".user").filter({ hasText: "yes" }).nth(1).waitFor();
      await yes.waitFor();
      await p.setViewportSize({ width: 390, height: 844 });
      assert.equal(await orderCount(p), 0);
      await p.evaluate(() => {
        window.SpeechRecognition = class {
          start() {
            window.mic = this;
            this.onstart();
          }
          abort() {
            window.aborted = true;
            this.onend();
          }
        };
      });
      await p.locator("#chat-form [data-action=mic]").click();
      await p.keyboard.press("Escape");
      assert.equal(await p.evaluate(() => window.aborted), true);
      await p.evaluate(() =>
        window.mic.onresult({ results: [[{ transcript: "yes" }]] }),
      );
      await p.locator("button.genie").click();
      await p.getByText("Review cart again", { exact: true }).click();
      await yes.waitFor();
      assert.equal(await orderCount(p), 0);
      await yes.click();
      await p
        .getByText(/Placed your order/)
        .first()
        .waitFor();
      assert.equal(await orderCount(p), 1);
    },
  );
  await check(
    2,
    "Receipt survives failed history and cart reads",
    async (first) => {
      for (const name of ["list_orders", "view_cart", "place_order"]) {
        const p = name === "list_orders" ? first : await page();
        await home(p);
        await addPaneer(p);
        await p.locator("[data-action=preview]").click();
        await p.route(
          "**/api/tools/" + name,
          async (r) => {
            if (name === "place_order") await r.fetch();
            await r.abort("failed");
          },
          { times: 1 },
        );
        await p.locator("[data-action=confirm]").click();
        const retry = p.getByText(
          name === "place_order" ? "Check orders" : "Retry loading updates",
          { exact: true },
        );
        await retry.waitFor();
        assert.equal(await p.locator("[data-action=confirm]").count(), 0);
        if (name !== "place_order")
          assert.match(await p.locator(".ticket").innerText(), /184/);
        await retry.click();
        await retry.waitFor({ state: "detached" });
        await p.locator(".ticket").waitFor();
        assert.equal(await orderCount(p), 1);
      }
    },
  );
  await check(
    3,
    "Slow startup, optional service outage and retry",
    async (p) => {
      const options = await hold(p, "options");
      await p.route("**/api/genie", (r) =>
        r.fulfill({ status: 503, json: { message: "Unavailable" } }),
      );
      await p.goto(h.base);
      await options.started;
      await ask(p, "Order a dosa");
      assert.equal(
        await p.locator("#hero-form input").inputValue(),
        "Order a dosa",
      );
      assert.equal(
        await p.locator("#hero-form button[type=button]").isDisabled(),
        true,
      );
      await options.release();
      await p.locator(".card").first().waitFor();
      assert.equal(await p.locator(".card").count(), 20);
      await p.locator("#hero-form input").press("Enter");
      await p.locator("[data-ask=yes]").waitFor();
      assert.ok(await p.locator("#chat-form [aria-label=Send]").isEnabled());
      // A transient read failure should recover without another guest session.
      let sessionRequests = 0;
      p.on("request", (request) => {
        if (request.url().endsWith("/api/session")) sessionRequests++;
      });
      for (const path of ["options", "tools/search_restaurants"]) {
        await p.route(
          "**/api/" + path,
          (r) => r.fulfill({ status: 503, body: "Temporarily unavailable" }),
          { times: 1 },
        );
      }
      await p.reload();
      await p.locator(".card").first().waitFor();
      assert.equal(sessionRequests, 1);
      // Stop after one retry and keep the draft available for manual recovery.
      await p.route("**/api/options", (r) => r.abort(), { times: 2 });
      await p.reload();
      await p.locator("#hero-form input").fill("Idli");
      await p.locator("[data-action=retry]").click();
      await p.locator(".card").first().waitFor();
      assert.equal(await p.locator("#hero-form input").inputValue(), "Idli");
      // Even a transient failure on a POST that can create a user stays manual.
      const before = sessionRequests;
      await p.route(
        "**/api/session",
        (r) => r.fulfill({ status: 503, body: "Temporarily unavailable" }),
        { times: 1 },
      );
      await p.reload();
      await p.locator("[data-action=retry]").waitFor();
      assert.equal(sessionRequests, before + 1);
    },
  );
  await check(
    4,
    "Temporary dish filters and saved profile rules",
    async (p) => {
      await home(p);
      const veg = p.locator("[data-filter=veg]");
      const filtered = async () => {
        await veg.click();
        await p.locator("[data-filter=veg][aria-pressed=true]").waitFor();
        await p.locator("[data-action=filters]").click();
        await p.locator("[name=max_price]").fill("200");
        await p.locator("[name=max_eta_minutes]").fill("50");
        await p.locator("#filters-form .primary").click();
        await p.locator("[data-filter=max_price][aria-pressed=true]").waitFor();
        await openMenu(p);
        await p.locator(".dish").first().waitFor();
        assert.equal(await p.locator(".dish .meat").count(), 0);
        for (const row of await p.locator(".dish").allInnerTexts()) {
          assert.ok(Number(row.match(/₹(\d+)/)[1]) <= 200);
          assert.ok(Number(row.match(/(\d+) min/)[1]) <= 50);
        }
        await p.locator("[data-action=menuFilters]").click();
      };
      await filtered();
      assert.equal(await p.locator(".dish .meat").count(), 7);
      await p.locator("[data-action=menuFilters]").click();
      assert.equal(await p.locator(".dish .meat").count(), 0);
      await close(p);
      assert.ok(
        (
          await p.request.put(h.base + "/api/me", {
            data: { city: "Bengaluru", diet: "veg", budget: 500 },
          })
        ).ok(),
      );
      await home(p);
      await filtered();
      assert.equal(await p.locator(".dish .meat").count(), 0);
      assert.equal(await p.locator(".dish").count(), 18);
    },
  );
  await check(
    5,
    "Rapid edits, queue recovery and keyboard focus",
    async (p) => {
      await home(p);
      await openMenu(p, "R031");
      const a = await hold(p, "tools/add_to_cart");
      await p.locator("[data-plus=D0751]").click();
      await a.started;
      await p.locator("[data-plus=D0752]").click();
      await a.release();
      await p.locator(".dish .step").nth(1).waitFor();
      assert.deepEqual(
        (await tool(p, "view_cart")).items.map((i) => i.id),
        ["D0751", "D0752"],
      );
      await close(p);
      await tool(p, "edit_cart", { mode: "clear" });
      assert.ok(
        (
          await p.request.put(h.base + "/api/me", {
            data: { city: "Bengaluru", diet: "nonveg", budget: 600 },
          })
        ).ok(),
      );
      await home(p);
      await openMenu(p);
      await p.locator("#menu-search").fill("Paneer");
      const d = p.locator(".dish").filter({ hasText: "Kadai Paneer" }).last();
      const plus = d.locator("[data-plus]");
      await plus.focus();
      const y = await p.locator(".body").evaluate((e) => e.scrollTop);
      await p.keyboard.press("Enter");
      await d.locator(".step").waitFor();
      assert.ok(await plus.evaluate((e) => e === document.activeElement));
      assert.equal(await p.locator(".body").evaluate((e) => e.scrollTop), y);
      await plus.click();
      await d.locator('[data-quantity="2"]').waitFor();
      await plus.click();
      await p
        .locator("#toast.show")
        .filter({ hasText: /exceeds|budget/i })
        .waitFor();
      await d.locator("[data-minus]").click();
      await d.locator('[data-quantity="1"]').waitFor();
    },
  );
  await check(
    6,
    "Unsaved preferences survive a failed save, signup and reload",
    async (p) => {
      await home(p);
      await p.locator("header .location").click();
      await p.locator("[name=diet]").selectOption("jain");
      await p.locator("[value=dairy]").check();
      const address = "44 Garden Road, Bengaluru";
      await p.locator("[name=address]").fill(address);
      const signup = p.locator("[data-action=signup]");
      await signup.click();
      await p.locator("[data-action=backToProfile]").click();
      assert.equal(await p.locator("[name=address]").inputValue(), address);
      await p.route(
        "**/api/me",
        (r) =>
          r.fulfill({
            status: 400,
            json: { message: "Please recheck the address." },
          }),
        { times: 1 },
      );
      await signup.click();
      await p.locator("[data-action=saveNext]").click();
      await p.getByText("Please recheck the address.").waitFor();
      assert.ok(await p.locator("[value=dairy]").isChecked());
      await signup.click();
      await p.locator("[data-action=saveNext]").click();
      await p.locator("#auth-form [name=name]").fill("Asha");
      await p
        .locator("#auth-form [name=email]")
        .fill("preferences@example.test");
      await p.locator("#auth-form [name=password]").fill("example-only-2026");
      await p.locator("#auth-form .primary").click();
      await p.locator("#avatar[data-action=profile]").waitFor();
      await home(p);
      await p.locator("#avatar").click();
      assert.equal(await p.locator("[name=diet]").inputValue(), "jain");
      assert.equal(await p.locator("[name=address]").inputValue(), address);
      assert.ok(await p.locator("[value=dairy]").isChecked());
      await p.locator("[name=diet]").selectOption("nonveg");
      await p.keyboard.press("Escape");
      await p.locator("[data-action=discard]").click();
      await p.locator("#avatar").click();
      assert.equal(await p.locator("[name=diet]").inputValue(), "jain");
    },
  );
  await check(
    7,
    "Delayed menu cannot replace a later menu, closed drawer or cart",
    async (p) => {
      await home(p);
      for (const view of ["menu", "close", "cart"]) {
        const delayed = await hold(p, "tools/get_menu");
        await openMenu(p, "R031");
        await delayed.started;
        if (view === "cart") {
          await p.locator("header [data-action=cart]").click();
          await p.locator(".empty").first().waitFor();
        } else {
          await openMenu(p, "R001");
          await p.locator("#menu-search").waitFor();
          if (view === "close") await close(p);
        }
        await delayed.release();
        await p.locator("[data-menu=R031]:enabled").waitFor();
        assert.equal(await p.locator("#panel").isVisible(), view !== "close");
        if (view !== "close") {
          assert.equal(
            await p.locator("#panel-title").innerText(),
            view === "cart" ? "Your cart" : "Chaat Hub 1",
          );
          await close(p);
        }
      }
    },
  );
  await check(
    8,
    "Two guests see host changes and revocation without tapping",
    async (host) => {
      await home(host);
      await addPaneer(host);
      await host.locator("[data-action=invite]").click();
      const link = await host.getByLabel("Invite link").inputValue();
      const guests = [await page(), await page(1280)];
      for (const p of guests) {
        await p.goto(link);
        await p.locator("#shared-summary").filter({ hasText: "184" }).waitFor();
      }
      const path = h.base + "/api/group/" + link.split("#join=")[1];
      const summary = await (
        await guests[0].request.get(path + "?summary=1")
      ).json();
      assert.deepEqual(Object.keys(summary).sort(), [
        "items",
        "restaurant",
        "revision",
        "total",
      ]);
      assert.deepEqual(Object.keys(summary.items[0]).sort(), [
        "name",
        "quantity",
      ]);
      await guests[0].route(
        "**/api/group/*?summary=1",
        (r) => r.abort("failed"),
        { times: 1 },
      );
      await guests[0].locator("#shared-dishes[inert]").waitFor();
      await guests[0].locator("#shared-dishes:not([inert])").waitFor();
      await close(host);
      await host.locator("header [data-action=cart]").click();
      await host.locator("[data-plus=D1216]").click();
      await host
        .locator("[data-action=preview]")
        .filter({ hasText: "368" })
        .waitFor();
      for (const p of guests)
        await p.locator("#shared-summary").filter({ hasText: "368" }).waitFor();
      await host.locator("[data-action=revoke]").click();
      for (const p of guests) {
        await p.getByText(/no longer active/i).waitFor();
        assert.equal(await p.locator("[data-share]").count(), 0);
        assert.equal(
          (await p.request.post(path, { data: { dish_id: "D1216" } })).status(),
          404,
        );
      }
    },
  );
  await check(
    9,
    "Custom limits, individual removal, zero rating and reset",
    async (p) => {
      await p.setViewportSize({ width: 1440, height: 900 });
      await home(p);
      const filters = () => p.locator("[data-action=filters]").click();
      const apply = () => p.locator("#filters-form .primary").click();
      const active = p.locator(".chip[aria-pressed=true]");
      await filters();
      for (const [k, v] of [
        ["max_price", "500"],
        ["min_rating", "3.5"],
        ["max_eta_minutes", "60"],
      ])
        await p.locator("[name=" + k + "]").fill(v);
      await apply();
      await active.nth(2).waitFor();
      assert.deepEqual(await active.allTextContents(), [
        "3.5+ rated",
        "Within 60 min",
        "Up to ₹500",
      ]);
      await p.locator("[data-filter=max_price]").click();
      await p.locator("[data-filter=max_price][aria-pressed=false]").waitFor();
      assert.deepEqual(await active.allTextContents(), [
        "3.5+ rated",
        "Within 60 min",
      ]);
      await filters();
      await p.locator("[name=min_rating]").fill("0");
      await apply();
      await active.filter({ hasText: "0+ rated" }).waitFor();
      await filters();
      await p.locator("#panel [data-action=reset]").click();
      await active.first().waitFor({ state: "detached" });
      assert.equal(
        await p.locator("[data-filter=min_rating]").textContent(),
        "4.2+ rated",
      );
    },
  );
  await check(
    10,
    "Search focus, feedback and responsive guest and member headers",
    async (p) => {
      await home(p);
      for (const member of [false, true]) {
        if (member) {
          const res = await p.request.post(h.base + "/api/signup", {
            data: {
              email: "header@example.test",
              password: "example-only-2026",
              name: "Asha",
              keepGuest: true,
              profile: { city: "Bengaluru" },
            },
          });
          assert.ok(res.ok(), res.status() + " during signup");
          await home(p);
        }
        await p.locator("#search").fill("chilli paneer");
        await p.getByText("4 kitchens", { exact: true }).waitFor();
        for (const w of [
          320, 360, 370, 375, 390, 410, 414, 580, 768, 780, 820, 960, 961, 1024,
          1050, 1051, 1060, 1280, 1366, 1440,
        ]) {
          await p.setViewportSize({ width: w, height: w > 780 ? 768 : 700 });
          const info = await p.evaluate(() => {
            const rect = (s) =>
              document.querySelector(s).getBoundingClientRect();
            return {
              overflow: document.body.scrollWidth - innerWidth,
              header: rect("header").height,
              dy: Math.abs(rect(".brand").top - rect("#avatar").top),
              city: rect("#city").width,
              input: rect("#search").width,
              gap:
                innerWidth <= 580
                  ? rect(".genie").left - rect("#search-form").right
                  : 0,
            };
          });
          assert.ok(
            info.overflow <= 0 &&
              info.header < 130 &&
              info.dy < 15 &&
              info.city > 25 &&
              info.input >= 92 &&
              info.gap >= 0,
            JSON.stringify({ w, member, info }),
          );
        }
        for (const w of [375, 1366]) {
          await p.setViewportSize({ width: w, height: w === 375 ? 700 : 768 });
          for (const [q, label] of [
            ["chilli paneer", "4 kitchens"],
            ["zzmissingzz", "0 kitchens"],
          ]) {
            await p.evaluate(() => window.scrollTo(0, 0));
            const field = p.locator("#search");
            await field.fill(q);
            await p
              .locator("#search-count")
              .filter({ hasText: label })
              .waitFor();
            assert.ok(
              await field.evaluate(
                (el) => document.activeElement === el && scrollY === 0,
              ),
            );
            await field.press("Enter");
            await p.locator("#title:focus").waitFor();
            assert.ok(
              await p
                .locator(".card,.empty")
                .first()
                .evaluate((el) => el.getBoundingClientRect().top < innerHeight),
            );
            assert.ok(
              await p
                .locator("#title")
                .evaluate(
                  (el) =>
                    el.getBoundingClientRect().top >=
                    document.querySelector("header").getBoundingClientRect()
                      .bottom,
                ),
            );
          }
        }
      }
    },
  );
} finally {
  await browser.close();
  await h.close();
}
if (!ran || failures) process.exitCode = 1;
