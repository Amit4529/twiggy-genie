import { z } from "zod";
import * as t from "./types.js";
const none = z.strictObject({});
const orderId = z.strictObject({ order_id: z.uuid() });
const tool = (description, inputSchema, outputSchema) => ({
  description,
  inputSchema,
  outputSchema,
});
export const tools = {
  search_restaurants: tool(
    "Search your delivery city. Open by default. Filters apply to the same dish. Prices in INR. Use get_menu to inspect each dish.",
    t.filters,
    t.results,
  ),
  get_menu: tool(
    "Show dietary matches with listed allergens and ETA. Check total against budget.",
    z.strictObject({ restaurant_id: t.rid }),
    t.menu,
  ),
  add_to_cart: tool(
    "Add portions by original dish ID. One restaurant per cart. Never places an order.",
    t.addition,
    t.cart,
  ),
  view_cart: tool("Review current portions and total.", none, t.cart),
  edit_cart: tool(
    "Set a quantity, remove a dish, clear, or swap a single dish. After explicit approval only, replace the whole cart with dish_id and quantity at the reviewed revision.",
    t.edit,
    t.cart,
  ),
  preview_order: tool(
    "Check the cart. Show items, total, delivery address and ETA to the user. Wait for an explicit yes before using this single-use ID.",
    none,
    t.preview,
  ),
  place_order: tool(
    "Only after user confirms the latest preview. If requires_second_confirmation is true, ask again and wait for another yes before using the new ID.",
    z.strictObject({ confirmation_id: t.confirmation }),
    t.placed,
  ),
  track_order: tool("Check a specific order you own.", orderId, t.order),
  cancel_order: tool(
    "Cancel your order before preparation begins.",
    orderId,
    t.order,
  ),
  list_orders: tool(
    "Your last 30 orders, newest first.",
    none,
    z.object({ orders: z.array(t.order) }),
  ),
};
