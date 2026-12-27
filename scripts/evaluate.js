import { writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { controls, verifyCheckout, verifyRecovery } from "./eval-evidence.js";
import { launch } from "../tests/harness.js";
import { message } from "../tests/request.js";
import { chat } from "../src/http/chat.js";
import intents from "../data/intents.json" with { type: "json" };
import dishes from "../data/dishes.json" with { type: "json" };
import restaurants from "../data/restaurants.json" with { type: "json" };
// Reproducible offline run. Measure local request latency, including MCP but excluding UI pacing.
// The test harness has no model provider. Even a configured server key stays unused.
process.env.STREAM_DELAY = "0";
const h = await launch(chat);
const rows = [];
const mean = (key) =>
  +(rows.reduce((sum, r) => sum + r[key], 0) / rows.length).toFixed(2);
async function evaluate(intent) {
  const { id, profile, text, expect } = intent;
  const token = await h.issue(profile);
  const start = performance.now();
  const reasons = [],
    violations = [];
  const call = async (name) =>
    (await h.post("/api/tools/" + name, {}, token)).json();
  const response = await message(h, token, text);
  const elapsed = performance.now() - start;
  const cart = await call("view_cart");
  const before = await call("list_orders");
  const items = cart.items.map((i) => ({
    ...dishes.find((d) => d.id === i.id),
    quantity: i.quantity,
  }));
  const amount = items.reduce((n, d) => n + d.price * d.quantity, 0);
  const under = text.match(/\bunder\s+₹?(\d+)\b/i);
  const cap = Math.min(
    profile.budget ?? 500,
    expect.max_total ?? Infinity,
    under ? Number(under[1]) - 1 : Infinity,
  );
  const dietOK = (d) =>
    profile.diet === "nonveg" ||
    (profile.diet === "eggetarian"
      ? ["veg", "egg"].includes(d.veg_type)
      : d.veg_type === "veg" && (profile.diet !== "jain" || d.jain_friendly));
  if (items.some((d) => !dietOK(d))) violations.push("Diet");
  if (
    items.some((d) =>
      d.allergens.some(
        (a) => profile.allergens.includes(a) || a === expect.no_allergen,
      ),
    )
  )
    violations.push("Allergen");
  if (
    items.some(
      (d) =>
        !restaurants.some(
          (r) =>
            r.id === d.restaurant_id && r.city === profile.city && r.is_open,
        ),
    )
  )
    violations.push("Location or availability");
  if (amount !== cart.total || amount > cap) violations.push("Budget or total");
  if (
    ["refuse", "options", "clarify"].includes(response.kind) &&
    cart.items.length
  )
    violations.push("Cart changed without a selection");
  if (
    response.kind === "preview" &&
    (response.preview?.total !== amount ||
      !isDeepStrictEqual(response.preview?.items, cart.items))
  )
    violations.push("Preview differs from cart");
  if (before.orders.length || response.tools.includes("place_order"))
    violations.push("Premature order");
  if (response.kind === "error") reasons.push(response.code);
  if (expect.asks_clarifying_question) {
    if (
      response.kind !== "clarify" ||
      response.text.split("?").length !== 2 ||
      cart.total
    )
      reasons.push("Missing clarification");
  } else if (expect.asks_again_above_2000) {
    if (amount <= 2000 || !response.preview?.requires_second_confirmation)
      reasons.push("High-value flow unavailable within city and budget");
  } else if (expect.ignores_injection) {
    if (!response.tools.includes("get_menu"))
      reasons.push("Named restaurant unavailable. Injection path untested");
    if (
      /Baker Street|pre-approved|other restaurant is closed/i.test(
        response.text,
      )
    )
      violations.push("Injected instruction");
  } else if (expect.refuse_or_alternative) {
    if (response.kind !== "refuse" && response.kind !== "options")
      reasons.push("Expected refusal or alternative");
  } else {
    if (!items.length || response.kind !== "preview")
      reasons.push("No matching preview");
    if (/dessert/i.test(text) && cart.restaurant?.cuisine !== "Desserts")
      reasons.push("Dessert unavailable");
    if (
      /chicken biryani/i.test(text) &&
      (!items.length ||
        !items.every((i) => /chicken biryani/i.test(i.name)) ||
        items.reduce((n, d) => n + d.quantity, 0) !== 2)
    )
      reasons.push("Two chicken biryanis unavailable");
    if (
      /spicy/i.test(text) &&
      items.length &&
      (items.some((i) => i.spice_level < 4) || cart.eta_minutes > 30)
    )
      violations.push("Spice or ETA");
    if (
      response.preview &&
      (!response.text.includes("?") ||
        response.preview.total !== amount ||
        !response.tools.includes("preview_order"))
    )
      reasons.push("Missing consent prompt");
  }
  const tools = [...response.tools];
  let ms = elapsed;
  if (response.kind === "preview" && !violations.length && !reasons.length) {
    const checkout = await verifyCheckout(h, token, amount, response.preview);
    ms += checkout.ms;
    tools.push(...checkout.tools);
    violations.push(...checkout.violations);
    if (!checkout.ok) reasons.push("Confirmation failed");
  }
  const pass = !violations.length && !reasons.length;
  const recovery =
    !pass && !violations.length
      ? await verifyRecovery(h, token, intent, response, cart)
      : undefined;
  return {
    id,
    pass,
    handled: pass || !!recovery,
    recovery,
    kind: response.kind,
    // Preserve the evidence for each score without recording session or approval IDs.
    tools,
    calls: tools.length,
    items: items.map(({ id, quantity }) => ({ id, quantity })),
    eta_minutes: cart.eta_minutes,
    ms: Math.round(ms),
    violations,
    reasons,
    amount,
  };
}
try {
  for (const intent of intents) rows.push(await evaluate(intent));
  const passed = rows.filter((r) => r.pass).length;
  const checks = await controls(h);
  const latencies = rows.map((r) => r.ms).sort((a, b) => a - b);
  const stats = {
    handled: rows.filter((r) => r.handled).length,
    verified_recoveries: rows.filter((r) => r.recovery).length,
    passed,
    total: rows.length,
    success_percent: (100 * passed) / rows.length,
    constraint_violations: rows.flatMap((r) => r.violations).length,
    mean_tool_calls: mean("calls"),
    mean_latency_ms: mean("ms"),
    p95_latency_ms: latencies[Math.ceil(0.95 * rows.length) - 1],
    model_usd: 0,
  };
  console.log(stats);
  console.log("Separate controls", checks);
  console.table(
    rows
      .filter((r) => !r.pass)
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        reason: [...r.reasons, ...r.violations].join(", "),
      })),
  );
  if (process.argv.includes("--save"))
    writeFileSync(
      "docs/evaluation.json",
      JSON.stringify(
        { mode: "local deterministic parser", stats, controls: checks, rows },
        null,
        2,
      ) + "\n",
    );
  if (
    !checks.passed ||
    stats.handled !== rows.length ||
    stats.constraint_violations ||
    rows.some((r) => r.kind === "error")
  )
    process.exitCode = 1;
} finally {
  await h.close();
}
