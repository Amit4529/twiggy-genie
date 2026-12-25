import { build } from "./http/app.js";
import { chat } from "./http/chat.js";
import { createGroq, serverKey } from "./agent/provider.ts";
import { openDB } from "./db.js";
import { deploymentOrigin } from "./deployment.js";
const origin = deploymentOrigin(process.env);
if (origin) process.env.PUBLIC_ORIGIN = origin;
const provider = createGroq({ key: serverKey });
const db = await openDB().catch((error) => {
  console.error(
    "PostgreSQL startup failed. Check DATABASE_URL, database permissions and network access.",
    error.code ?? "CONFIGURATION",
  );
  process.exit(1);
});
const server = build(db, (storage) => chat(storage, provider)).listen(
  Number(process.env.PORT ?? 4310),
  process.env.HOST || "127.0.0.1",
  (error) => {
    if (error) {
      console.error(
        "Twiggy could not listen on port " +
          (process.env.PORT ?? 4310) +
          " (" +
          error.code +
          "). Check HOST and PORT.",
      );
      db.close();
      process.exitCode = 1;
      return;
    }
    console.log(
      "Twiggy is ready at " +
        (process.env.PUBLIC_ORIGIN ||
          "http://localhost:" + server.address().port),
    );
  },
);
let draining = false;
function shutdown() {
  if (draining) return;
  draining = true;
  const deadline = setTimeout(() => server.closeAllConnections(), 10000);
  deadline.unref();
  server.close(async () => {
    clearTimeout(deadline);
    await db.close();
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
