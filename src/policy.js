import { check } from "./errors.js";
export function suitable(d, diet) {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return ["veg", "egg"].includes(d.veg_type);
    case "veg":
      return d.veg_type === "veg";
    case "jain":
      return d.veg_type === "veg" && d.jain_friendly;
    default:
      return false;
  }
}
export function conflict(d, p) {
  if (!suitable(d, p.diet))
    return {
      code: "DIET",
      message: d.name + " conflicts with your " + p.diet + " diet.",
    };
  const hit = d.allergens.find((a) => p.allergens.includes(a));
  if (hit)
    return {
      code: "ALLERGEN",
      message:
        d.name +
        " lists " +
        hit.replace("_", " ") +
        ". I kept it out of the cart.",
    };
}
export function allow(d, p) {
  const issue = conflict(d, p);
  if (issue) check(false, issue.code, issue.message);
}
export function checkTotal(total, p) {
  check(
    total <= p.budget,
    "BUDGET",
    "₹" +
      total +
      " exceeds the ₹" +
      p.budget +
      " budget by ₹" +
      (total - p.budget) +
      ". Reduce the quantity or request a saved budget change with manage_budget.",
  );
}
