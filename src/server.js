import { build } from "./http/app.js";
import { chat } from "./http/chat.js";
import { createGroq, serverKey } from "./agent/provider.ts";
import { openDB } from "./db.js";
const provider = createGroq({ key: serverKey });
const db = openDB(process.env.DB_PATH || ".local/twiggy.sqlite");
const server = build(db, (storage) => chat(storage, provider)).listen(
  Number(process.env.PORT ?? 4310),
  process.env.HOST || "127.0.0.1",
  () => {
    console.log("Twiggy is ready at http://localhost:" + server.address().port);
  },
);
function shutdown() {
  server.close(() => db.close());
  server.closeAllConnections();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
