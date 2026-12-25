import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { connect, callTool } from "../src/mcp/client.js";
import { setTimeout as pause } from "node:timers/promises";
// Use a private network, disposable credentials and a random loopback port.
// The application receives no host database, member, or model credentials.
const suffix = randomBytes(6).toString("hex");
const network = "twiggy-test-" + suffix,
  pg = "pg-" + suffix,
  web = "app-" + suffix;
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 35000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const origin = "https://p01--twiggy--demo.code.run";
process.env.POSTGRES_PASSWORD = randomBytes(24).toString("hex");
process.env.DATABASE_URL =
  "postgresql://postgres:" +
  process.env.POSTGRES_PASSWORD +
  "@" +
  pg +
  ":5432/postgres";
const started = [];
async function ready(fn) {
  for (let i = 0; i < 60; i++) {
    try {
      if (await fn()) return;
    } catch {}
    await pause(400);
  }
  throw Error("Readiness timeout");
}
let client;
docker("network", "create", network);
try {
  docker(
    "run",
    "--rm",
    "-d",
    "--name",
    pg,
    "--network",
    network,
    "-e",
    "POSTGRES_PASSWORD",
    "postgres:17-bookworm",
  );
  started.push(pg);
  await ready(() =>
    docker(
      "exec",
      pg,
      "pg_isready",
      "-h",
      "127.0.0.1",
      "-U",
      "postgres",
    ).includes("accepting connections"),
  );
  docker(
    "run",
    "--rm",
    "-d",
    "--name",
    web,
    "--network",
    network,
    "-e",
    "DATABASE_URL",
    "-e",
    "NF_HOSTS=" + new URL(origin).hostname,
    "-e",
    "TRUST_PROXY=1",
    "-p",
    "127.0.0.1::7860",
    "twiggy-genie:postgres-check",
  );
  started.unshift(web);
  const address = async () => {
    const base = "http://" + docker("port", web, "7860/tcp");
    await ready(
      async () =>
        (await fetch(base + "/health", { signal: AbortSignal.timeout(1500) }))
          .ok,
    );
    return base;
  };
  let base = await address();
  assert.equal(docker("exec", web, "whoami"), "node");
  docker("exec", web, "test", "!", "-f", "/app/data/intents.json");
  assert.equal((await fetch(base + "/live")).status, 200);
  const html = await (await fetch(base)).text();
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(asset && (await fetch(base + asset)).ok);
  assert.equal(
    (
      await (
        await fetch(base + "/.well-known/oauth-protected-resource/mcp")
      ).json()
    ).resource,
    origin + "/mcp",
  );
  const post = (path, body, headers = {}) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", origin, ...headers },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await post("/api/session", {}, { origin: "https://unrelated.example" }))
      .status,
    403,
  );
  const session = await post("/api/session", {});
  assert.match(session.headers.get("set-cookie"), /Secure/);
  assert.equal((await post("/mcp", {})).status, 401);
  const { token } = await (
    await post("/api/eval/token", { city: "Pune", diet: "veg", budget: 500 })
  ).json();
  const chat = await post(
    "/api/chat",
    { text: "show me spicy food" },
    { authorization: "Bearer " + token },
  );
  const lines = (await chat.text())
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row));
  assert.ok(lines.some((line) => line.tool === "search_restaurants"));
  assert.ok(lines.at(-1).result?.text && lines.at(-1).result?.kind !== "error");
  console.log(
    "Non-root app, compiled assets, health, origin checks, secure cookies, MCP discovery, authentication and streamed chat passed.",
  );
  client = await connect(base + "/mcp", token);
  await callTool(client, "add_to_cart", { dish_id: "D0558", quantity: 1 });
  const { confirmation_id, total } = await callTool(client, "preview_order");
  assert.equal(total, 100);
  const order = await callTool(client, "place_order", { confirmation_id });
  assert.ok(order.order_id);
  await client.close();
  docker("restart", web);
  base = await address();
  client = await connect(base + "/mcp", token);
  const recovered = await callTool(client, "track_order", {
    order_id: order.order_id,
  });
  assert.equal(recovered.total, 100);
  await assert.rejects(callTool(client, "place_order", { confirmation_id }), {
    code: "CONFIRMATION",
  });
  assert.equal((await callTool(client, "list_orders")).orders.length, 1);
  console.log(
    "MCP checkout, persistence after app restart and replay rejection passed.",
  );
} finally {
  if (client) await client.close().catch(() => {});
  for (const name of started) {
    try {
      docker("stop", name);
    } catch {}
  }
  docker("network", "rm", network);
}
