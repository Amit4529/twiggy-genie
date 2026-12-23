import { z } from "zod";
import { stages } from "../lifecycle.js";
import { diet, allergens } from "../profile.js";
export const rid = z.string().regex(/^R\d{3}$/);
export const did = z.string().regex(/^D\d{4}$/);
const price = z.int().nonnegative();
const positive = z.int().positive();
const rating = z.number().min(0).max(5);
const spice = price.max(5);
const restaurant = z.object({
  id: rid,
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating,
  is_open: z.boolean(),
  open_hours: z.string(),
  price_band: positive,
});
const dish = z.object({
  id: did,
  restaurant_id: rid,
  name: z.string(),
  price,
  prep_minutes: positive,
  eta_minutes: positive,
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  spice_level: spice,
  rating,
});
const summary = restaurant.extend({
  distance_km: z.number(),
  min_price: price,
  eta_minutes: positive,
  matches: positive,
  top_dishes: z.array(dish),
});
export const filters = z.strictObject({
  city: z.string().max(60).optional(),
  query: z.string().max(128).optional(),
  cuisine: z.string().max(60).optional(),
  diet: diet.optional(),
  veg: z.boolean().optional(),
  exclude_allergens: z.array(z.enum(allergens)).optional(),
  min_rating: rating.optional(),
  min_price: price.optional(),
  max_price: price.optional(),
  max_eta_minutes: positive.optional(),
  min_spice: spice.optional(),
  max_spice: spice.optional(),
  include_closed: z.boolean().optional(),
  rank_by: z.enum(["rating", "price", "eta"]).optional(),
});
export const results = z.object({ restaurants: z.array(summary) });
export const menu = z.object({ restaurant, dishes: z.array(dish) });
export const addition = z.strictObject({
  dish_id: did,
  quantity: positive.max(99).default(1),
  revision: price.optional(),
  restaurant_id: rid.optional(),
});
export const edit = z
  .strictObject({
    mode: z.enum(["set", "remove", "clear", "swap", "replace"]),
    dish_id: did.optional(),
    replace_id: did.optional(),
    quantity: positive.max(99).optional(),
    revision: price.optional(),
  })
  .refine(
    (a) =>
      a.mode === "clear" ||
      (a.dish_id &&
        (a.mode !== "swap" || a.replace_id) &&
        (a.mode !== "set" || a.quantity) &&
        (a.mode !== "replace" || (a.quantity && a.revision !== undefined)) &&
        (a.mode === "swap" || !a.replace_id)),
    "Choose a dish and the fields for this edit.",
  );
export const cart = z.object({
  items: z.array(dish.extend({ quantity: positive })),
  total: price,
  restaurant: restaurant.nullable(),
  eta_minutes: price,
  revision: price,
});
export const confirmation = z.string().min(1).max(128);
export const preview = cart.extend({
  confirmation_id: confirmation,
  expires_at: positive,
  requires_second_confirmation: z.boolean(),
  address: z.string(),
});
export const order = cart.extend({
  address: z.string(),
  order_id: z.uuid(),
  placed_at: positive,
  status: z.enum([...stages, "CANCELLED"]),
});
export const placed = z.object({
  ...order.partial().shape,
  total: price,
  requires_second_confirmation: z.boolean().optional(),
  confirmation_id: confirmation.optional(),
  expires_at: positive.optional(),
});
