export const categories = {
  "South Indian": 0,
  "North Indian": 1,
  Chinese: 2,
  Desserts: 3,
  Biryani: 4,
  "Street Food": 5,
  Healthy: 6,
  Seafood: 7,
};
const dishes = [
  "Mysore Masala Dosa",
  "Chettinad Chicken",
  "Rava Upma",
  "Idli Sambar",
  "Medu Vada",
  "Lemon Rice",
  "Veg Manchurian",
  "Kung Pao Chicken",
  "Chilli Paneer",
  "Schezwan Fried Rice",
  "Egg Fried Rice",
  "Veg Hakka Noodles",
  "Paneer Biryani",
  "Egg Biryani",
  "Veg Dum Biryani",
  "Mutton Biryani",
  "Hyderabadi Chicken Biryani",
  "Pav Bhaji",
  "Vada Pav",
  "Pani Puri",
  "Dabeli",
  "Bhel Puri",
  "Chicken Kathi Roll",
  "Sprouts Chaat",
  "Paneer Tikka Salad",
  "Millet Khichdi",
  "Grilled Chicken Bowl",
  "Quinoa Salad",
  "Rasmalai",
  "Fruit Custard",
  "Peanut Chikki",
  "Gulab Jamun",
  "Chocolate Brownie",
  "Jeera Rice",
  "Chole Bhature",
  "Dal Makhani",
  "Aloo Paratha",
  "Rogan Josh",
  "Butter Chicken",
  "Paneer Butter Masala",
  "Kadai Paneer",
  "Veg Thali",
  "Fish Fry",
  "Crab Masala",
  "Prawn Curry",
  "Masala Dosa",
];
const sets = {
  "South Indian": [0, 8],
  "North Indian": [1, 11, 9, 10],
  Chinese: [2, 2, 2],
  Desserts: [3],
  Biryani: [4],
  "Street Food": [5],
  Healthy: [6],
  Seafood: [7],
};
export function photo(cuisine, id = "", name = "") {
  const index = dishes.indexOf(name.split(" (")[0]);
  if (index >= 0)
    return `<span class="photo dish-photo atlas${Math.floor(index / 16)} x${index % 4} y${Math.floor(index / 4) % 4}" aria-hidden="true"></span>`;
  const alternatives = sets[cuisine] ?? [0];
  let n = alternatives[Number(id.slice(1) || 0) % alternatives.length];
  if (name) {
    n = categories[cuisine] ?? 0;
    if (/idli|vada|upma/i.test(name)) n = 8;
    if (/chicken/i.test(name) && cuisine !== "Biryani") n = 9;
    if (/jeera|lemon rice|^rice$/i.test(name)) n = 10;
    if (/chole|bhature/.test(name.toLowerCase())) n = 11;
  }
  return `<span class="photo p${n}" aria-hidden="true"></span>`;
}
