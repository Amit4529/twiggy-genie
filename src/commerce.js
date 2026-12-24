import { atomic, user } from "./db.js";
import { search, menu } from "./catalog.js";
import { viewCart, change } from "./cart.js";
import { preview, place } from "./checkout.js";
import { track, history } from "./lifecycle.js";
import { check } from "./errors.js";
export function commerce(db, id, name, args) {
  return atomic(db, () => {
    const u = user(db, id);
    switch (name) {
      case "search_restaurants":
        return search(db, u.profile, args);
      case "get_menu":
        return menu(db, args.restaurant_id, u.profile);
      case "view_cart":
        return viewCart(db, u);
      case "add_to_cart":
      case "edit_cart":
        return change(db, u, args);
      case "preview_order":
        return preview(db, u, args);
      case "place_order":
        return place(db, u, args.confirmation_id);
      case "track_order":
      case "cancel_order":
        return track(db, id, args.order_id, name === "cancel_order");
      case "list_orders":
        return {
          orders: history(db, id, {
            order_prefix: args?.order_prefix,
            city: args?.current_city_only ? u.profile.city : undefined,
          }),
        };
      default:
        check(false, "TOOL", "Unknown tool.", 404);
    }
  });
}
