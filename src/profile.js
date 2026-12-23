import { z } from "zod";
import { cities, distance } from "./geo.js";
export const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export const allergens = [
  "peanut",
  "dairy",
  "egg",
  "soy",
  "shellfish",
  "tree_nut",
  "gluten",
];
const aliases = {
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  milk: "dairy",
  lactose: "dairy",
  eggs: "egg",
  soya: "soy",
  tree_nuts: "tree_nut",
  cashew: "tree_nut",
  almond: "tree_nut",
  prawn: "shellfish",
  shrimp: "shellfish",
  wheat: "gluten",
};
export const allergyList = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .transform((a) => a.replace(/[\s-]+/g, "_"))
      .transform((a) => aliases[a] ?? a)
      .pipe(z.enum(allergens)),
  )
  .max(20)
  .transform((a) => [...new Set(a)]);
export const cityName = z
  .string()
  .trim()
  .transform((c) =>
    Object.keys(cities).find(
      (k) =>
        k.toLowerCase() ===
        (c.toLowerCase() === "bangalore" ? "bengaluru" : c.toLowerCase()),
    ),
  )
  .pipe(z.enum(Object.keys(cities)));
export const profile = z
  .strictObject({
    city: cityName,
    diet,
    allergens: allergyList.default([]),
    budget: z.int().min(1).max(1000000).default(500),
    address: z.string().trim().min(2).max(180).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine(
    (p) => (p.lat === undefined) === (p.lng === undefined),
    "Supply both coordinates or neither.",
  )
  .transform((p) => {
    const [lat, lng] = cities[p.city];
    return { address: p.city + " centre", lat, lng, ...p };
  })
  .refine(
    (p) => distance(p, { lat: cities[p.city][0], lng: cities[p.city][1] }) < 75,
    "Choose a delivery point in your city.",
  );
export const guestProfile = {
  city: "Bengaluru",
  diet: "nonveg",
  allergens: [],
  budget: 500,
};
