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
  return atomic(db, async () => {
    const id = randomUUID();
    const guest = await retireGuest(db, guestToken);
    if (input.keepGuest)
      check(
        guest,
        "SESSION",
        "This guest session ended. Reload before creating an account.",
        409,
      );
    // Even an opted-in import only copies the shopping draft and favorites.
    // Guest orders, chats, approvals and shared links never become member data.
    const source = input.keepGuest ? guest : null;
    await db.run(
      "INSERT INTO users(id,email,password,profile,kind,display_name,cart) VALUES($1,$2,$3,$4,'member',$5,$6)",
      id,
      input.email,
      hash,
      source?.profile ?? JSON.stringify(profile.parse(input.profile)),
      input.name ?? null,
      source?.cart ?? "[]",
    );
    if (source) {
      await db.run(
        "INSERT INTO favorites(owner,restaurant_id,saved_at) SELECT $1,restaurant_id,saved_at FROM favorites WHERE owner=$2",
        id,
        source.id,
      );
      await db.run(
        "INSERT INTO order_limits(owner,city,constraints_json) SELECT $1,city,constraints_json FROM order_limits WHERE owner=$2 AND city=$3",
        id,
        source.id,
        JSON.parse(source.profile).city,
      );
    }
    return issue(db, id, "member");
  });
}
async function retireGuest(db, token) {
  if (!token) return;
  const guest = await db.get(
    "SELECT u.id,u.profile,u.cart FROM users u JOIN sessions s ON s.owner=u.id WHERE s.hash=$1 AND s.expires>$2 AND u.kind='guest' FOR UPDATE OF u,s",
    digest(token),
    Date.now(),
  );
  if (!guest) return;
  await db.run("DELETE FROM sessions WHERE owner=$1", guest.id);
  await db.run("DELETE FROM previews WHERE owner=$1", guest.id);
  await db.run(
    "UPDATE users SET invite=NULL,invite_expires=NULL WHERE id=$1",
    guest.id,
  );
  return guest;
}
export async function login(db, body, guestToken) {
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
  return atomic(db, async () => {
    await retireGuest(db, guestToken);
    return issue(db, row.id, "member");
  });
}
