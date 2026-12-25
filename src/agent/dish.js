import { catalogLabel } from "../catalog-label.js";
import { dishes } from "../seed.js";

// A price, a diet or a quantity can qualify a dish but cannot identify one.
// Keep unrecognized nouns so "paneer momos" cannot degrade into "paneer".
function words(list) {
  return new Set(
    list
      .filter((d) => catalogLabel(d.name))
      .flatMap((d) => d.name.toLowerCase().match(/[a-z]+/g) ?? []),
  );
}
const seedWords = words([...dishes.values()]);
export async function vocabulary(db) {
  return {
    words: words(await db.all("SELECT DISTINCT name FROM dishes")),
    restaurants: (
      await db.all("SELECT id,name,is_open,city FROM restaurants")
    ).filter((r) => catalogLabel(r.name)),
  };
}
const context = new Set(
  `
 craving really right delicious tasty kindly looking wanna grab choose lets fetch take have wanting try eat eating feeling mood available a an the of i me my we us you please can could would like want need get give bring
 order place deliver add put buy send find list show search suggest recommend pick
 for and or to from that with in at by only am is im m any some something anything
 food dish dishes meal meals lunch dinner breakfast snack snacks hungry now whatever they
 it this that there your cart office people person portions portion plates plate servings serving
 fresh good best nice quick cheap fast light spicy hot mild less more low spice very extra
 today near nearby restaurants kitchen arrives arrive within under below than upto up
 budget max maximum most around price cost rated rating above over stars star rupees rs
 min mins minute minutes veg vegetarian jain eggetarian nonveg pure meat no
 south north indian chinese street healthy seafood dessert desserts
 remove delete double another make change swap replace switch instead milder
 ek aur bhai mujhe chahiye mangwa mangao de do kar dena dedo laana lao kuch jaldi
 mein se kam ka ki ke andar bhi sasta wala wali x
`
    .trim()
    .split(/\s+/),
);

export function dishRequest(cleaned, quantities, dishWords = seedWords) {
  const terms = [],
    missing = [];
  for (const word of cleaned.match(/[\p{L}\p{M}]+/gu) ?? []) {
    if (word === "chowmein") terms.push("chow", "mein");
    else if (word !== "veg" && dishWords.has(word)) terms.push(word);
    else if (!context.has(word) && !Object.hasOwn(quantities, word))
      missing.push(word);
  }
  const query = [...new Set(terms)].join(" ");
  return { query, unresolved: missing.join(" ") };
}

// One spelling error may produce a suggestion, never an automatic addition.
function near(word, candidate) {
  if (Math.abs(word.length - candidate.length) > 1) return false;
  let i = 0;
  while (i < word.length && word[i] === candidate[i]) i++;
  if (word.length !== candidate.length)
    return (
      word.slice(i + Number(word.length > candidate.length)) ===
      candidate.slice(i + Number(word.length < candidate.length))
    );
  if (word.slice(i + 1) === candidate.slice(i + 1)) return true;
  return (
    word[i] === candidate[i + 1] &&
    word[i + 1] === candidate[i] &&
    word.slice(i + 2) === candidate.slice(i + 2)
  );
}
export function suggestSpelling(unresolved, dishWords = seedWords) {
  if (!/^[a-z]{4,24}$/.test(unresolved)) return;
  const matches = [...dishWords].filter(
    (w) => w.length >= 4 && near(unresolved, w),
  );
  if (matches.length === 1) return matches[0];
}
export { matchesDish } from "../dish-match.js";
