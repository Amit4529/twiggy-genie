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
  offer: z.object({ dish_id: did, price, eta_minutes: positive }),
  min_price: price,
  eta_minutes: positive,
  matches: positive,
  top_dishes: z.array(dish),
});
export const filters = z.strictObject({
  city: z.string().max(60).optional(),
  query: z.string().max(128).optional(),
  dish_only: z.boolean().optional(),
  restaurant_name: z.string().trim().min(1).max(100).optional(),
  portions: positive.max(99).optional(),
  max_total: price.optional(),
  exclude_dish_id: did.optional(),
  exclude_dish_ids: z.array(did).max(600).optional(),
  veg_type: z.enum(["veg", "nonveg", "egg"]).optional(),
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
const costs = z.object({
  minimum_total: price,
  shortfall: price,
  affordable_portions: price,
});
export const results = z.object({
  restaurants: z.array(summary),
  guidance: costs
    .partial()
    .extend({
      code: z.enum([
        "CITY",
        "CLOSED",
        "UNKNOWN_RESTAURANT",
        "BUDGET",
        "ETA",
        "NOT_LISTED",
        "DIETARY",
        "FILTERS",
      ]),
      message: z.string(),
      limit: price,
      portions: positive,
      minimum_eta: positive.optional(),
      alternative: costs.optional(),
      suggested_restaurant: z.object({ id: rid, name: z.string() }).optional(),
    })
    .optional(),
});
export const menu = z.object({ restaurant, dishes: z.array(dish) });
const guard = z
  .strictObject({
    expected_price: price.optional(),
    max_total: positive.optional(),
    exclude_allergens: z.array(z.enum(allergens)).optional(),
    diet: diet.optional(),
    max_eta_minutes: positive.optional(),
    min_spice: spice.optional(),
    max_spice: spice.optional(),
  })
  .optional();
export const review = z.strictObject({ guard, revision: price.optional() });
export const addition = z.strictObject({
  dish_id: did,
  guard,
  quantity: positive.max(99).default(1),
  revision: price.optional(),
  restaurant_id: rid.optional(),
});
// The SDK requires an object at the schema root. Generate both discovery
// and runtime validation from the same strict, disjoint variants.
function variants(shape, choices) {
  const oneOf = choices.map((schema) => {
    const { $schema, ...fields } = z.toJSONSchema(schema, {
      target: "draft-7",
      io: "input",
    });
    return fields;
  });
  return z
    .strictObject(shape)
    .refine(
      (value) => choices.some((schema) => schema.safeParse(value).success),
      "Supply the fields for exactly one operation.",
    )
    .meta({ oneOf });
}
const budget = positive.max(1000000);
const approval_id = z.string().min(24).max(128);
export const budgetAction = variants(
  {
    mode: z.enum(["view", "propose", "confirm", "cancel"]),
    budget: budget.optional(),
    approval_id: approval_id.optional(),
  },
  [
    z.strictObject({ mode: z.literal("view") }),
    z.strictObject({ mode: z.literal("propose"), budget }),
    z.strictObject({ mode: z.literal("cancel"), approval_id }),
    z.strictObject({ mode: z.literal("confirm"), approval_id, budget }),
  ],
);
export const budgetResult = z.object({
  status: z.enum(["current", "pending", "updated", "cancelled"]),
  saved_budget: budget,
  order_limit: budget,
  revision: price,
  message: z.string(),
  proposed_budget: budget.optional(),
  approval_id: approval_id.optional(),
  expires_at: positive.optional(),
});
const revision = price.optional();
const amount = positive.max(99);
const line = { dish_id: did, revision };
export const edit = variants(
  {
    mode: z.enum(["set", "remove", "clear", "swap", "replace"]),
    dish_id: did.optional(),
    replace_id: did.optional(),
    guard,
    quantity: amount.optional(),
    revision,
  },
  [
    z.strictObject({ mode: z.literal("clear"), revision }),
    z.strictObject({
      mode: z.literal("remove"),
      ...line,
      quantity: amount.optional(),
    }),
    z.strictObject({
      mode: z.literal("set"),
      ...line,
      quantity: amount,
      guard,
    }),
    z.strictObject({
      mode: z.literal("swap"),
      ...line,
      replace_id: did,
      quantity: amount.optional(),
      guard,
    }),
    z.strictObject({
      mode: z.literal("replace"),
      dish_id: did,
      revision: price,
      quantity: amount,
      guard,
    }),
  ],
);
export const cart = z.object({
  unavailable: z
    .array(z.strictObject({ id: did, quantity: positive }))
    .optional(),
  items: z.array(dish.extend({ quantity: positive })),
  total: price,
  restaurant: restaurant.nullable(),
  eta_minutes: price,
  revision: price,
});
export const confirmation = z.string().min(1).max(128);
const approval = {
  approval_url: z.url().optional(),
  approval_message: z.string().optional(),
};
export const preview = cart.extend({
  ...approval,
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
const repeat = z.strictObject({
  ...approval,
  total: positive.min(2001),
  requires_second_confirmation: z.literal(true),
  confirmation_id: confirmation,
  expires_at: positive,
});
export const placed = variants(
  {
    ...order.partial().shape,
    ...approval,
    total: price,
    requires_second_confirmation: z.literal(true).optional(),
    confirmation_id: confirmation.optional(),
    expires_at: positive.optional(),
  },
  [order.strict(), repeat],
);
