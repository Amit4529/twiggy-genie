import { randomUUID } from "node:crypto";
import { digest, secret } from "../auth.js";
import { check } from "../errors.js";

const read = new Set([
  "search_restaurants",
  "get_menu",
  "view_cart",
  "list_orders",
  "track_order",
]);
const order = new Set([
  "add_to_cart",
  "edit_cart",
  "preview_order",
  "place_order",
  "cancel_order",
]);
export const allowed = (link, name) =>
  !link || read.has(name) || (link.permission === "order" && order.has(name));
export const readOnly = (name) => read.has(name);
export const day = 86400000;

export async function record(db, id, action, outcome = "ok") {
  await db.run(
    "INSERT INTO assistant_events(link,action,outcome,occurred) VALUES($1,$2,$3,$4)",
    id,
    action,
    outcome,
    Date.now(),
  );
  await db.run(
    "DELETE FROM assistant_events WHERE link=$1 AND id <= (SELECT id FROM assistant_events WHERE link=$2 ORDER BY id DESC LIMIT 1 OFFSET 100)",
    id,
    id,
  );
}

export async function newLink(
  db,
  owner,
  label,
  permission,
  resource,
  client = null,
  days = 30,
) {
  await db.run("SELECT id FROM users WHERE id=$1 FOR UPDATE", owner);
  const now = Date.now();
  check(
    (
      await db.get(
        "SELECT count(*) n FROM assistant_links WHERE owner=$1 AND revoked IS NULL AND expires>$2",
        owner,
        now,
      )
    ).n < 20,
    "LIMIT",
    "Revoke an existing connection before adding another.",
    409,
  );
  const id = randomUUID(),
    token = "tw_" + secret(),
    expires = now + day * days;
  await db.run(
    `INSERT INTO assistant_links(id,owner,label,permission,client,resource,credential,access_until,expires,created) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    id,
    owner,
    label,
    permission,
    client,
    resource,
    digest(token),
    client ? now + 3600000 : expires,
    expires,
    now,
  );
  await record(db, id, "connected");
  return { id, token, expires };
}

export async function revokeLink(db, id, owner) {
  const result = await db.run(
    "UPDATE assistant_links SET revoked=$1 WHERE id=$2 AND owner=$3 AND revoked IS NULL",
    Date.now(),
    id,
    owner,
  );
  check(result.rowCount, "LINK", "Connection no longer active.", 404);
  await db.run(
    "DELETE FROM previews WHERE id IN (SELECT preview FROM assistant_reviews WHERE link=$1)",
    id,
  );
  await db.run("DELETE FROM oauth_refresh WHERE link=$1", id);
  await record(db, id, "revoked");
}

export async function authenticateLink(db, hash, resource, lock = false) {
  const link = await db.get(
    `SELECT id,owner,permission,resource,credential,client FROM assistant_links
    WHERE credential=$1 AND resource=$2 AND revoked IS NULL AND access_until>$3 AND expires>$4` +
      (lock ? " FOR UPDATE" : ""),
    hash,
    resource,
    Date.now(),
    Date.now(),
  );
  check(
    link,
    "AUTH",
    "Assistant access expired or revoked. Reconnect in Twiggy.",
    401,
  );
  return link;
}

export async function pendingReview(db, owner) {
  const row = await db.get(
    `SELECT r.ticket,r.approved,l.label,p.snapshot,p.expires,p.repeated FROM assistant_reviews r
    JOIN previews p ON p.id=r.preview JOIN assistant_links l ON r.link=l.id
    JOIN users u ON p.owner=u.id
    WHERE p.owner=$1 AND l.owner=p.owner AND p.revision=u.revision AND p.expires>$2 AND l.expires>$3 AND l.revoked IS NULL`,
    owner,
    Date.now(),
    Date.now(),
  );
  if (!row) return null;
  const { snapshot, ...fields } = row;
  return { ...fields, cart: JSON.parse(snapshot) };
}

export async function decideReview(db, owner, ticket, approve) {
  await db.run("SELECT id FROM users WHERE id=$1 FOR UPDATE", owner);
  const review = await pendingReview(db, owner);
  check(
    review && review.ticket === ticket && !review.approved,
    "REVIEW",
    "This request has changed or ended. Ask for a fresh preview.",
    409,
  );
  const { link, preview } = await db.get(
    "SELECT link,preview FROM assistant_reviews WHERE ticket=$1",
    ticket,
  );
  if (approve)
    await db.run(
      "UPDATE assistant_reviews SET approved=1 WHERE ticket=$1",
      ticket,
    );
  else await db.run("DELETE FROM previews WHERE id=$1", preview);
  await record(db, link, approve ? "approved" : "declined");
  return { approved: approve };
}

// The checkout secret stays with the calling assistant. The browser receives
// only a review reference and must supply a separate signed-in member session.
export async function attachReview(db, link, receipt) {
  if (!link) return receipt;
  const ticket = randomUUID();
  await db.run(
    "INSERT INTO assistant_reviews(ticket,link,preview) VALUES($1,$2,$3) ON CONFLICT(preview) DO UPDATE SET ticket=excluded.ticket,link=excluded.link,approved=0",
    ticket,
    link.id,
    receipt.confirmation_id,
  );
  return {
    ...receipt,
    approval_url: new URL("/#review=" + ticket, link.resource).href,
    approval_message:
      "Show the cart and this link. Wait for the account owner to approve in Twiggy and confirm here before calling place_order.",
  };
}

export async function requireReview(db, link, preview) {
  const row = await db.get(
    "SELECT link,approved FROM assistant_reviews WHERE preview=$1",
    preview,
  );
  check(
    row?.link === link?.id,
    "CONFIRMATION",
    "Use your own latest preview.",
    409,
  );
  check(
    !row || row.approved,
    "APPROVAL",
    "Waiting for the owner to approve this preview in Twiggy. Keep the same confirmation ID.",
    409,
  );
}
