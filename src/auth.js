import {
  randomUUID,
  randomBytes,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { profile } from "./profile.js";
import { check } from "./errors.js";
import { atomic } from "./db.js";
const derive = promisify(scrypt);
export const secret = () => randomBytes(32).toString("base64url");
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(10).max(128);
const credentials = z.strictObject({ email, password });
export async function issue(db, id, kind) {
  const token = secret();
  const ttl = kind === "eval" ? 3600000 : 86400000;
  await db.run("DELETE FROM sessions WHERE expires<=$1", Date.now());
  await db.run(
    "INSERT INTO sessions VALUES($1,$2,$3)",
    digest(token),
    id,
    Date.now() + ttl,
  );
  return token;
}
export async function identify(db, token) {
  const id =
    token &&
    (
      await db.get(
        "SELECT owner FROM sessions WHERE hash=$1 AND expires>$2",
        digest(token),
        Date.now(),
      )
    )?.owner;
  check(id, "AUTH", "Please sign in again.", 401);
  return id;
}
export function create(db, raw, kind = "eval", mail = null, hash = null) {
  const p = profile.parse(raw);
  return atomic(db, async () => {
    const id = randomUUID();
    if (mail)
      check(
        !(await db.get("SELECT id FROM users WHERE email=$1", mail)),
        "EXISTS",
        "Email already registered.",
        409,
      );
    await db.run(
      "INSERT INTO users(id,email,password,profile,kind) VALUES($1,$2,$3,$4,$5)",
      id,
      mail,
      hash,
      JSON.stringify(p),
      kind,
    );
    return issue(db, id, kind);
  });
}
export async function signup(db, body, guestToken) {
  const input = credentials
    .extend({
      profile: z.unknown(),
      name: z.string().trim().min(1).max(50).optional(),
      keepGuest: z.boolean().optional(),
    })
    .parse(body);
  const salt = secret();
  const key = await derive(input.password, salt, 64);
  const hash = salt + "." + key.toString("hex");
  if (!input.keepGuest) {
    const token = await create(db, input.profile, "member", input.email, hash);
    if (input.name)
      await db.run(
        "UPDATE users SET display_name=$1 WHERE id=$2",
        input.name,
        await identify(db, token),
      );
    return token;
  }
  // The old session is retired in the same transaction as the upgrade.
  // Do not accept a user ID, cart or profile from the form for this operation.
  return atomic(db, async () => {
    const owner = await identify(db, guestToken);
    check(
      !(await db.get("SELECT id FROM users WHERE email=$1", input.email)),
      "EXISTS",
      "This email already has an account. Please sign in.",
      409,
    );
    const saved = await db.run(
      "UPDATE users SET kind='member',email=$1,password=$2,display_name=$3,revision=revision+1,invite=NULL WHERE id=$4 AND kind='guest'",
      input.email,
      hash,
      input.name ?? null,
      owner,
    );
    check(
      saved.rowCount === 1,
      "SESSION",
      "Please sign out before creating another account.",
      409,
    );
    await db.run("DELETE FROM sessions WHERE owner=$1", owner);
    await db.run("DELETE FROM previews WHERE owner=$1", owner);
    return issue(db, owner, "member");
  });
}
export async function login(db, body) {
  const input = credentials.parse(body);
  const row = await db.get(
    "SELECT id,password FROM users WHERE email=$1",
    input.email,
  );
  const [salt, hash] = row?.password.split(".") ?? [secret(), "00".repeat(64)];
  const key = await derive(input.password, salt, 64);
  check(
    timingSafeEqual(key, Buffer.from(hash, "hex")) && row,
    "LOGIN",
    "Check your email and password.",
    401,
  );
  return issue(db, row.id, "member");
}
