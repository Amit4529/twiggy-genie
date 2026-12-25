import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect } from "node:net";
import { WebSocketServer, createWebSocketStream, WebSocket } from "ws";
import { neonConfig, Pool } from "@neondatabase/serverless";
import { testDatabaseUrl } from "./harness.js";
import { deploymentOrigin } from "../src/deployment.js";
import { databaseConfig, openDB } from "../src/db.js";
import { create, identify } from "../src/auth.js";
import { commerce } from "../src/commerce.js";
import { build } from "../src/http/app.js";

test("Single public Northflank domain pins OAuth and checkout to HTTPS", () => {
  const env = {
    NODE_ENV: "production",
    NF_HOSTS: "p01--twiggy--demo.code.run",
  };
  assert.equal(deploymentOrigin(env), "https://p01--twiggy--demo.code.run");
  for (const NF_HOSTS of [
    "p01--twiggy.code.run,other.code.run",
    "p01--twiggy.code.run/redirect",
    "p01--twiggy.code.run.example.org",
    "user@twiggy.code.run",
    "https://twiggy.code.run",
  ]) {
    assert.throws(
      () => deploymentOrigin({ ...env, NF_HOSTS }),
      /PUBLIC_ORIGIN/,
    );
    assert.equal(
      deploymentOrigin({
        ...env,
        NF_HOSTS,
        PUBLIC_ORIGIN: "https://food.example",
      }),
      "https://food.example",
    );
  }
  assert.equal(
    deploymentOrigin({
      NODE_ENV: "production",
      RENDER_EXTERNAL_URL: "https://twiggy.onrender.com",
    }),
    "https://twiggy.onrender.com",
  );
});

test("Only the static launcher can appear in the Hub iframe", async (t) => {
  const prior = process.env.HF_SPACE_HOST;
  process.env.HF_SPACE_HOST = "owner-demo.hf.space";
  const server = build({}).listen(0, "127.0.0.1");
  t.after(() => {
    if (prior === undefined) delete process.env.HF_SPACE_HOST;
    else process.env.HF_SPACE_HOST = prior;
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const root = "http://127.0.0.1:" + server.address().port;
  const frame = await fetch(root, { headers: { "sec-fetch-dest": "iframe" } });
  assert.equal(frame.status, 200);
  assert.match(
    frame.headers.get("content-security-policy"),
    /frame-ancestors https:\/\/huggingface\.co/,
  );
  assert.match(frame.headers.get("vary"), /Sec-Fetch-Dest/);
  assert.match(await frame.text(), /Open Twiggy/);
  assert.equal(frame.headers.get("set-cookie"), null);
  const normal = await fetch(root + "/live", {
    headers: { "sec-fetch-dest": "iframe" },
  });
  assert.match(
    normal.headers.get("content-security-policy"),
    /frame-ancestors 'self'/,
  );
  assert.equal(normal.headers.get("x-frame-options"), "SAMEORIGIN");
});

test("Docker Space uses the direct HTTPS origin and a Neon WebSocket pool", () => {
  const space = {
    NODE_ENV: "production",
    HF_SPACE_HOST: "owner-app.hf.space,food.example",
  };
  assert.equal(deploymentOrigin(space), "https://owner-app.hf.space");
  assert.equal(
    deploymentOrigin({ ...space, PUBLIC_ORIGIN: "https://food.example" }),
    "https://food.example",
  );
  assert.equal(
    deploymentOrigin({ SPACE_HOST: "old-app.hf.space" }),
    "https://old-app.hf.space",
  );
  for (const PUBLIC_ORIGIN of [
    "http://app.example",
    "https://app.example/",
    "https://user:pass@app.example",
    "",
  ])
    assert.throws(
      () => deploymentOrigin({ NODE_ENV: "production", PUBLIC_ORIGIN }),
      /PUBLIC_ORIGIN/,
    );
  const url =
    "postgresql://user@ep-demo.neon.tech/demo?sslmode=require&channel_binding=require";
  assert.equal(databaseConfig(url, true).Pool, Pool);
  assert.throws(
    () => databaseConfig(url.replace("-demo.", "-demo-pooler."), true),
    /direct/,
  );
  assert.throws(() => databaseConfig("postgres://localhost/db", true), /Neon/);
});

test("Space driver completes checkout through WebSockets with the same isolation and rollback rules", async (t) => {
  const target = new URL(testDatabaseUrl());
  if (!["127.0.0.1", "localhost"].includes(target.hostname))
    return t.skip("Loopback test PostgreSQL required");
  const schema = "test_" + randomUUID().replaceAll("-", "");
  const bridge = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(bridge, "listening");
  bridge.on("connection", (socket) => {
    const pg = connect(Number(target.port || 5432), target.hostname);
    const stream = createWebSocketStream(socket);
    stream.on("error", () => pg.destroy());
    pg.on("error", () => stream.destroy());
    stream.on("close", () => pg.destroy());
    pg.on("close", () => socket.close());
    stream.pipe(pg).pipe(stream);
  });
  const prior = process.env.HF_SPACE_HOST;
  const { webSocketConstructor, pipelineConnect } = neonConfig;
  t.after(() => {
    neonConfig.webSocketConstructor = webSocketConstructor;
    neonConfig.pipelineConnect = pipelineConnect;
    if (prior === undefined) delete process.env.HF_SPACE_HOST;
    else process.env.HF_SPACE_HOST = prior;
    for (const socket of bridge.clients) socket.terminate();
    bridge.close();
  });
  process.env.HF_SPACE_HOST = "demo.hf.space";
  // The test bridge speaks standard PostgreSQL SCRAM instead of Neon's proxy handshake.
  neonConfig.pipelineConnect = false;
  const requests = [];
  neonConfig.webSocketConstructor = class extends WebSocket {
    constructor(url) {
      requests.push(url);
      super("ws://127.0.0.1:" + bridge.address().port);
    }
  };
  const url = new URL(target);
  url.host = "ep-loopback.neon.tech";
  url.port = "";
  url.search = "?sslmode=require&channel_binding=require";
  const db = await openDB({ url: url.href, schema });
  try {
    assert.equal((await db.get("SELECT count(*) n FROM dishes")).n, 3000);
    const user = await identify(
      db,
      await create(db, { city: "Pune", diet: "veg", budget: 400 }),
    );
    await commerce(db, user, "add_to_cart", { dish_id: "D0558", quantity: 1 });
    const preview = await commerce(db, user, "preview_order", {});
    assert.equal(preview.total, 100);
    const confirm = () =>
      commerce(db, user, "place_order", {
        confirmation_id: preview.confirmation_id,
      });
    const results = await Promise.allSettled([confirm(), confirm()]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await db.get("SELECT count(*) n FROM orders")).n, 1);
    assert.ok(
      requests.length > 0 &&
        requests.every(
          (url) => new URL(url).origin === "wss://ep-loopback.neon.tech",
        ),
    );
  } finally {
    try {
      await db.run("DROP SCHEMA " + schema + " CASCADE");
    } finally {
      await db.close();
    }
  }
});
