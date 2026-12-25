import { atomic, user } from "./db.js";
import { manageBudget } from "./budget.js";
import { discover } from "./discovery.js";
import { menu } from "./catalog.js";
import { viewCart, change } from "./cart.js";
import { preview, place } from "./checkout.js";
import { track, history } from "./lifecycle.js";
import { check } from "./errors.js";
import {
  allowed,
  authenticateLink,
  attachReview,
  record,
} from "./mcp/links.js";
export function commerce(db, id, name, args, link) {
  return atomic(db, async () => {
    if (link) {
      const current = await authenticateLink(
        db,
        link.credential,
        link.resource,
        true,
      );
      check(
        current.owner === id &&
          current.id === link.id &&
          allowed(current, name),
        "FORBIDDEN",
        "Your connection cannot perform this action.",
        403,
      );
      await db.run(
        "UPDATE assistant_links SET last_used=$1 WHERE id=$2",
        Date.now(),
        link.id,
      );
      await record(db, link.id, name);
    }
    const u = await user(db, id, true);
    switch (name) {
      case "search_restaurants":
        return discover(db, u, args);
      case "manage_budget":
        return manageBudget(db, u, args);
      case "get_menu":
        return menu(db, args.restaurant_id, u.profile);
      case "view_cart":
        return viewCart(db, u);
      case "add_to_cart":
      case "edit_cart":
        return change(db, u, args);
      case "preview_order":
        return attachReview(db, link, await preview(db, u, args));
      case "place_order":
        return place(db, u, args.confirmation_id, link, args);
      case "track_order":
      case "cancel_order":
        return track(db, id, args.order_id, name === "cancel_order");
      case "list_orders":
        return {
          orders: await history(db, id, {
            order_prefix: args?.order_prefix,
            city: args?.current_city_only ? u.profile.city : undefined,
          }),
        };
      default:
        check(false, "TOOL", "Unknown tool.", 404);
    }
  });
}
