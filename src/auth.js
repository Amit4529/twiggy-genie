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
export function issue(db, id, kind) {
  const token = secret();
  const ttl = kind === "eval" ? 3600000 : 86400000;
  db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
    digest(token),
    id,
    Date.now() + ttl,
  );
  return token;
}
export function identify(db, token) {
  const id =
    token &&
    db
      .prepare("SELECT owner FROM sessions WHERE hash=? AND expires>?")
      .get(digest(token), Date.now())?.owner;
  check(id, "AUTH", "Please sign in again.", 401);
  return id;
}
export function create(db, raw, kind = "eval", mail = null, hash = null) {
  const p = profile.parse(raw);
  return atomic(db, () => {
    const id = randomUUID();
    if (mail)
      check(
        !db.prepare("SELECT id FROM users WHERE email=?").get(mail),
        "EXISTS",
        "Email already registered.",
        409,
      );
    db.prepare(
      "INSERT INTO users(id,email,password,profile,kind) VALUES(?,?,?,?,?)",
    ).run(id, mail, hash, JSON.stringify(p), kind);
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
    const token = create(db, input.profile, "member", input.email, hash);
    if (input.name)
      db.prepare("UPDATE users SET display_name=? WHERE id=?").run(
        input.name,
        identify(db, token),
      );
    return token;
  }
  // The old session is retired in the same transaction as the upgrade.
  // Do not accept a user ID, cart or profile from the form for this operation.
  return atomic(db, () => {
    const owner = identify(db, guestToken);
    check(
      !db.prepare("SELECT id FROM users WHERE email=?").get(input.email),
      "EXISTS",
      "This email already has an account. Please sign in.",
      409,
    );
    const saved = db
      .prepare(
        "UPDATE users SET kind='member',email=?,password=?,display_name=?,revision=revision+1,invite=NULL WHERE id=? AND kind='guest'",
      )
      .run(input.email, hash, input.name ?? null, owner);
    check(
      saved.changes === 1,
      "SESSION",
      "Please sign out before creating another account.",
      409,
    );
    db.prepare("DELETE FROM sessions WHERE owner=?").run(owner);
    db.prepare("DELETE FROM previews WHERE owner=?").run(owner);
    return issue(db, owner, "member");
  });
}
export async function login(db, body) {
  const input = credentials.parse(body);
  const row = db
    .prepare("SELECT id,password FROM users WHERE email=?")
    .get(input.email);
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
