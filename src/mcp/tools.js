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
    "Search your delivery city. Supply restaurant_name for an exact kitchen, portions and max_total for an entire order. max_price is per portion. When empty, explain guidance.message and ask before changing constraints or using another listing. Open by default. Filters apply to the same dish. rank_by sorts restaurants and dishes, open first. Quote offer.price (INR) with offer.eta_minutes for its dish. This is the cheapest match unless ranking by eta, when min_price may refer to another dish. Use get_menu for details.",
    t.filters,
    t.results,
  ),
  manage_budget: tool(
    "View the saved and active order limits. Only propose a new saved budget when explicitly requested. Show the impact and obtain independent user approval for that exact amount before confirm. Send the same budget and the private approval_id within two minutes, or cancel. Never use checkout consent for a budget change.",
    t.budgetAction,
    t.budgetResult,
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
  view_cart: tool(
    "Review available portions and subtotal. Remove unavailable lines by ID before checkout.",
    none,
    t.cart,
  ),
  edit_cart: tool(
    "Set requires dish_id and quantity. Remove subtracts quantity, or deletes the whole line if omitted. Clear takes only an optional revision. Swap replaces replace_id with dish_id and preserves the count unless quantity is specified. After explicit approval only, replace the entire cart with dish_id and quantity at the reviewed revision.",
    t.edit,
    t.cart,
  ),
  preview_order: tool(
    "Check the cart. Show items, total, delivery address and ETA to the user. Wait for an explicit yes before using this single-use ID.",
    t.review,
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
    "Up to 30 orders, newest first. Optional 8-character order prefix searches all your orders.",
    z.strictObject({
      current_city_only: z.boolean().optional(),
      order_prefix: z
        .string()
        .regex(/^[a-f0-9]{8}$/)
        .optional(),
    }),
    z.object({ orders: z.array(t.order) }),
  ),
};
