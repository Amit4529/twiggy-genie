import { openDB } from "../src/db.js";
import { build } from "../src/http/app.js";
import { once } from "node:events";
export async function launch(agent, path = ":memory:") {
  const db = openDB(path);
  const server = build(db, agent).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, body, token) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
  async function issue(profile = { city: "Bengaluru", diet: "veg" }) {
    const res = await post("/api/eval/token", profile);
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()).token;
  }
  function close() {
    server.close();
    server.closeAllConnections();
    db.close();
  }
  return { db, server, base, post, issue, close };
}
