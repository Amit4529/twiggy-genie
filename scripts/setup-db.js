import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { parseEnv } from "node:util";
import { execFileSync } from "node:child_process";

const env = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
const keys = [
  "TWIGGY_PG_ADMIN",
  "TWIGGY_PG_APP",
  "TWIGGY_PG_TEST",
  "DATABASE_URL",
  "TEST_DATABASE_URL",
];
if (!keys.some((k) => env[k] || process.env[k])) {
  const [admin, app, test] = Array.from({ length: 3 }, () =>
    randomBytes(32).toString("hex"),
  );
  const values = [
    admin,
    app,
    test,
    "postgresql://twiggy:" + app + "@127.0.0.1:55437/twiggy",
    "postgresql://twiggy_test:" + test + "@127.0.0.1:55437/twiggy_test",
  ];
  appendFileSync(
    ".env",
    "\n# Private local PostgreSQL credentials. Keep these with the Docker volume.\n" +
      keys.map((k, i) => k + "=" + values[i]).join("\n") +
      "\n",
    { mode: 0o600 },
  );
} else if (!keys.every((k) => env[k])) {
  throw new Error(
    "Local database settings are incomplete or a custom database is already configured. No credentials changed.",
  );
}
execFileSync("docker", ["compose", "up", "-d", "--wait", "db"], {
  stdio: "inherit",
});
