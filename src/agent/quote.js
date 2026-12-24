// Recheck the terms of the offer inside the transaction that writes it.
export function quote(c, item, filters = {}) {
  return {
    expected_price: item?.price,
    max_total: c.limit,
    diet: c.diet,
    exclude_allergens: c.avoid,
    max_eta_minutes: c.eta,
    min_spice: filters.min_spice,
    max_spice: filters.max_spice,
  };
}
