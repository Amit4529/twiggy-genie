import { dishRequest } from "./dish.js";
import { restaurants } from "../seed.js";
export const quantityWords = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  paanch: 5,
};
export const count = (x) =>
  Object.hasOwn(quantityWords, x) ? quantityWords[x] : Number(x);
function portions(s) {
  const pair =
    /\b(?:a pair of|a couple of|for both of us|hum dono ke liye|dono mila ke)\b/.test(
      s,
    );
  // Strip units before extracting the count. A rating, ETA or rupee amount
  // cannot be interpreted as a portion count, even after "for".
  const source = s
    .replace(spiceLevel, " ")
    .replace(
      /\b(?:rated|rating|above|over)\s+(?:(?:above|over) )?\d+(?:\.\d+)?|\b\d+(?:\.\d+)?\+?\s*stars?\b/g,
      " ",
    )
    .replace(/\b(?:remove|delete) (?:a|an) /g, "remove one ")
    .replace(/^(remove|delete) ([a-z ]+) (\d+)$/, "$1 $3 $2")
    .replace(/\b\d+\s*(?:ke andar|se kam|rupees?|rs|mins?|minutes?)\b/g, " ");
  const value = "(?:\\d+|zero|" + Object.keys(quantityWords).join("|") + ")";
  const match =
    source.match(
      new RegExp(
        "(?:^(?!do (?:you|i|we|not)\\b)|\\b(?:make (?:it|that)|change (?:it|that) to|for|order|add|remove|delete|i want|i need|get me|give me|mujhe|bhai|x)\\s+)(" +
          value +
          ")(?:x)?\\b",
      ),
    ) ??
    source.match(
      new RegExp(
        "\\b(" +
          value +
          ")(?:x\\b|\\s+(?:plates?|portions?|servings?|pieces?)\\b)",
      ),
    );
  const invalid =
    /(?:^|\s)[−-]\s*\d|\b\d+\s*\/\s*\d+|\d*\.\d+|\b\d+e[+-]?\d+\b/.test(source);
  return {
    quantity: match ? count(match[1]) : pair ? 2 : 1,
    explicitQuantity: pair || !!match,
    invalidNumber: invalid,
  };
}
export function normalize(input) {
  // Give spoken deadlines a unit before extracting prices or portions.
  return input
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .trim()
    .replace(
      /^(?:(?:hey+|hell+o+|hi+|namaste|good (?:morning|afternoon|evening))\b[\s,!.:-]*)?(?:twiggy\s+)?(?:genie|jini|jinni|jeeni|jenny|jennie|geni|geny|ginny|jeannie)\b[\s,!.:-]*/,
      "",
    )
    .replace(
      /^(?:hey+|hell+o+|hi+|namaste|good (?:morning|afternoon|evening))\b[\s,!.:-]*/,
      "",
    )
    .replace(/\bfor m\s+e\b/g, "for me")
    .replace(/\b(?:sh?ambh?(?:aa?|e|u)r)\b/g, "sambar")
    .replace(/\b(?:idly|idlii|idlis|idlys|idilli|idali|idlli)\b/g, "idli")
    .replace(/\b(?:could|can|would|will)\s+(?:you|u)\s+(?:please\s+)?/g, "")
    .replace(/\b(?:i'd|i would|i'd really)\s+like\s+(?:to\s+)?/g, "")
    .replace(/\b(?:pls|plz|kindly)\b/g, "please")
    .replace(/^(bhai|yaar|mujhe),\s*/, "$1 ")
    .replace(/\b(?:half[- ](?:an?[- ])?hour|aadhe? ghante)\b/g, "30 minutes")
    .replace(/\b(?:a )?quarter (?:of )?an hour\b/g, "15 minutes")
    .replace(/\b(?:an|one|1) (?:hour|hr)\b/g, "60 minutes")
    .replace(
      /\b(fifteen|twenty|thirty|forty|forty[- ]five|sixty) (?:minutes?|mins?)\b/g,
      (_, n) =>
        ({
          fifteen: 15,
          twenty: 20,
          thirty: 30,
          forty: 40,
          "forty five": 45,
          sixty: 60,
        })[n.replace("-", " ")] + " minutes",
    )
    .replace(
      /\b(?:a bit|a little|slightly|much) (?=less spicy|milder|less hot)/g,
      "",
    )
    .replace(/\bless hot\b/g, "less spicy")
    .replace(
      /^(?:please[\s,]+)+(?=(?:remove|delete|make|change|add|double|swap|replace|switch|clear|empty)\b)/,
      "",
    )
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/₹/g, "")
    .replace(/(\d)(?=rs\b|rupees?\b)/g, "$1 ")
    .replace(/,/g, " and ")
    .replace(
      /\bch(?:ow|ou|au|aw|o)[ -]*m(?:ein|ien|een|in|ain|en|enin|eing)s?\b/g,
      "chowmein",
    )
    .replace(/\b(?:noodle|nudles|noodels)\b/g, "noodles")
    .replace(/\bkadhai\b/g, "kadai")
    .replace(/चाउमीन|चाऊमीन|चाउमिन|चौमीन/g, "chowmein")
    .replace(/[.!?]+$/, "")
    .replace(/\b(non[- ]?veg(?:etarian)?)\b/g, "nonveg")
    .replace(/\b(anda)\b/g, "egg")
    .replace(/\b(biryanis|biriyani)\b/g, "biryani")
    .replace(
      /\b(dosas|idlis|parathas|salads|brownies|pizzas|burgers)\b/g,
      (s) => s.slice(0, -1),
    )
    .replace(/\b(meetha|meethi|mithai|sweets)\b/g, "dessert")
    .replace(/\b(ek|do|teen|char|chaar|paanch)\s+sau\b/g, (_, w) =>
      String(100 * (quantityWords[w] ?? 4)),
    )
    .replace(/\b(\d+)\s*(?:rupaye|rupees?|rs)?\s*se kam\b/g, "below $1")
    .replace(/(\d+)\s*रुपये?\s*से कम/g, "below $1")
    .replace(/\b(teekha|tikha|teekhi)\b/g, "spicy")
    .replace(/\bshakahari\b/g, "veg")
    .replace(/\s+/g, " ")
    .trim();
}
export function affirmative(s) {
  return /^(yes( please| confirm| place it| go ahead)?|confirm( order)?|place (it|my order|order|the order)|haan( ji)?|han|kar do|go ahead|proceed|ok(ay)? confirm)$/.test(
    s,
  );
}

const allergyPatterns = {
  peanut: "peanuts?|ground[- ]?nuts?|moongfali|mungfali",
  egg: "eggs?|anda",
  dairy: "dairy|milk|lactose",
  shellfish: "shellfish|prawns?|shrimp|crab",
  soy: "soy|soya",
  tree_nut: "tree[ _-]?nuts?|cashews?|almonds?",
  gluten: "gluten|wheat",
};
const spiceLevel =
  /\bspice level (?:of )?(\d+)(?:\s*\/\s*5|\s+out of 5)?\b(?![./]\d)/g;
const noSpice =
  /\b(?:(?:no|zero|without|no added|without any) (?:spice|spices|chilli|chili|heat)|spice[- ]free|bilkul (?:teekha|spicy) nahi|spice level (?:0|zero))\b/g;
const allergenName =
  "(?:" + Object.values(allergyPatterns).join("|") + "|nuts?)";
const allergySequence = new RegExp(
  "\\b(?:avoid|without|no|allergic to|skip|allergy to|bina|can't eat|cannot eat|can't have|cannot have) (?:any )?(" +
    allergenName +
    "(?: (?:and|or) (?:and )?" +
    allergenName +
    ")*)\\b",
  "g",
);
export function parseRequest(text, p, vocab) {
  const commands = {
    "/help": "help",
    "/budget": "show my budget",
    "/orders": "show my orders",
    "/cart": "what is in my cart",
    "/track": "track my order",
    "/review": "review cart",
    "/restaurants": "show restaurants",
  };
  const normalized = normalize(text);
  const s = Object.hasOwn(commands, normalized)
    ? commands[normalized]
    : normalized;
  const question =
    /^(?:is|are|does|do you (?:have|sell|serve)|can i (?:see|check)|how (?:much|spicy|long)|what(?:'s| is)|which|tell me (?:about|if))\b/.test(
      s,
    ) ||
    (/\b(?:available|in stock|cost|price|ingredients|allergens)\b/.test(s) &&
      !/^(?:order|add|buy|get me|give me)\b/.test(s));
  let cleaned = s
    .replace(/\b(?:severely|highly|very) allergic to\b/g, "allergic to")
    .replace(allergySequence, (_all, list) =>
      list
        .split(/ (?:and|or) (?:and )?/)
        .map((name) => "avoid " + name)
        .join(" "),
    );
  const avoid = new Set(p.allergens);
  for (const [key, pattern] of Object.entries(allergyPatterns)) {
    const mention = new RegExp(
      "(?:\\b(?:avoid|allergic to|no|without|skip|allergy to|bina) (?:any )?(?:" +
        pattern +
        ")\\b|\\b(?:" +
        pattern +
        ")[ -]?(?:free|allergy|nahi|mat daalna)\\b)",
      "g",
    );
    if (mention.test(cleaned)) {
      avoid.add(key);
      cleaned = cleaned.replace(mention, " ");
    }
  }
  if (/\b(?:avoid nuts?|nut[- ]free|nuts? allergy)\b/.test(cleaned)) {
    cleaned = cleaned.replace(
      /\b(?:avoid nuts?|nut[- ]free|nuts? allergy)\b/g,
      " ",
    );
    avoid.add("tree_nut");
    avoid.add("peanut");
  }
  const excluded = [...avoid];
  // Strip only disclosure framing after extracting the exclusion. Other
  // unrecognised words still prevent a partial match from editing the cart.
  if (excluded.length > (p.allergens?.length ?? 0))
    cleaned = cleaned
      .replace(/^(?:wait|actually|hold on)(?: and)?\s+/, "")
      .replace(
        /\b(?:i have|i am|i'm|i suffer from) (?:an? )?(?:severe |serious |bad )?(?=\s|$)/g,
        " ",
      );
  const amounts = portions(
    normalize(text.replace(/₹\s*(\d[\d,]*)/g, "$1 rupees")),
  );
  // Never weaken an earlier cap when more than one upper bound is present.
  const bounds = [
    ...s.matchAll(
      /\b(under|below|less than|within|upto|up to|budget(?: of| is| to)?|max(?:imum)?|at most|around|no more than|not more than)\s*(?:rs\.?\s*)?(\d+)\b(?!\s*(?:min|minute))/g,
    ),
    ...s.matchAll(/()(\d+)\s*(?:ke andar|se kam|rupees|rs\b)/g),
    ...text.matchAll(/()(?:₹|\brs\.?\s*)\s*(\d[\d,]*)/gi),
  ].map((m) => m.map((v) => v.replaceAll(",", "")));
  const ceiling = (m) =>
    Number(m[2]) - Number(/under|below|less than|se kam/.test(m[0]));
  const money = bounds.sort((a, b) => ceiling(a) - ceiling(b))[0];
  const limit = money ? ceiling(money) : undefined;
  const deadlines = [
    ...s.matchAll(
      /\b(?:(less than|under|below|before|within|at most|no more than)\s+)?(\d+)\s*(?:min(?:ute)?s?|minute mein)\b/g,
    ),
  ];
  const eta = deadlines.length
    ? Math.min(
        ...deadlines.map(
          ([, op, n]) =>
            Number(n) -
            Number(["less than", "under", "below", "before"].includes(op)),
        ),
      )
    : undefined;
  const filters = { exclude_allergens: excluded };
  const rating =
    s.match(/(?:rated|rating|above)\s*(?:above |over )?(\d(?:\.\d)?)/) ??
    s.match(/(\d(?:\.\d)?)\+?\s*stars?/);
  if (rating)
    filters.min_rating =
      Number(rating[1]) + (/above|over/.test(rating[0]) ? 0.001 : 0);
  if (eta !== undefined) filters.max_eta_minutes = eta;
  const levels = [...s.matchAll(spiceLevel)].map((m) => Number(m[1]));
  const kick = /\bwith (?:a )?(?:serious |real )?kick\b/.test(s);
  if (levels.length) {
    filters.min_spice = filters.max_spice = levels[0];
    cleaned = cleaned.replace(spiceLevel, " ");
  } else if (s.match(noSpice)) {
    filters.max_spice = 0;
    cleaned = cleaned.replace(noSpice, " ");
  } else if (/\b(?:medium (?:spicy|spice)|moderately spicy)\b/.test(s)) {
    filters.min_spice = filters.max_spice = 3;
    cleaned = cleaned.replace(/\b(?:medium|moderately) (?=spic)/g, "");
  } else if (
    /\b(mild|less spicy|not (?:(?:too|very|that) )?spicy|kam spicy|low spice|non spicy)\b/.test(
      s,
    )
  )
    filters.max_spice = 2;
  else if (/\b(?:extra|very|super) spicy\b/.test(s)) filters.min_spice = 5;
  else if (kick || /\b(spicy|hot|spice|fiery)\b/.test(s)) filters.min_spice = 4;
  if (/\b(?:no|without|avoid) nonveg\b/.test(s)) filters.diet = "veg";
  else if (/\bnonveg\b/.test(s)) filters.veg_type = "nonveg";
  if (/\bjain\b/.test(s)) filters.diet = "jain";
  else if (/\b(veg|vegetarian|pure veg|no meat)\b/.test(s))
    filters.diet = "veg";
  else if (/\beggetarian\b/.test(s)) filters.diet = "eggetarian";
  const cuisine = s.match(
    /\b(south indian|north indian|chinese|desserts?|street food|healthy|seafood)\b/,
  );
  if (cuisine)
    filters.cuisine = cuisine[1].startsWith("dessert")
      ? "Desserts"
      : cuisine[1];
  const named = (vocab?.restaurants ?? restaurants).find((r) => {
    const needle = r.name.toLowerCase();
    const start = s.indexOf(needle);
    if (start < 0) return false;
    return (
      !/[a-z0-9]/.test(s[start - 1] ?? "") &&
      !/[a-z0-9]/.test(s[start + needle.length] ?? "")
    );
  });
  const unknownRestaurant =
    !named && s.match(/\b(?:from|at) ([a-z][a-z ]+ \d+)\b/)?.[1];
  if (unknownRestaurant) {
    cleaned = cleaned.replace(unknownRestaurant, "");
    if (!levels.length && !kick && !/spicy|hot|fiery/.test(cleaned))
      delete filters.min_spice;
  }
  if (named)
    cleaned = cleaned.replace(/\b(?:the )?menu (?:at|of|from|for)\b/g, " ");
  if (named) cleaned = cleaned.replace(named.name.toLowerCase(), "");
  if (named && !levels.length && !kick && !/spicy|hot|fiery/.test(cleaned))
    delete filters.min_spice;
  // A preparation detail such as “made from rice batter” is not a second dish.
  // Extract restrictions before removing ingredient descriptions from dish keywords.
  if (question) {
    cleaned = cleaned.replace(
      /\b(?:how much|how spicy|do you|does|are|in stock|ingredients|allergens|contains?|sell|serve|tell me about|what's|what is|what)\b/g,
      " ",
    );
    if (!levels.length && /\bhow spicy\b/.test(s)) delete filters.min_spice;
  }
  const dishText = cleaned
    .replace(/\b(?:dono|sab|total) mila (?:ke|kar)\b/g, " ")
    .replace(/\bi (?:feel|would feel) like (?:having|trying|eating)?\b/g, " ")
    .replace(
      /\b(?:what (?:would you |do you )?(?=(?:recommend|suggest)\b)|fiery|with (?:a )?(?:serious |real )?kick|not (?:too |very |that )?(?=spicy)|super (?=spicy))\b/g,
      " ",
    )
    .replace(
      /\bthinking (?:to|of|about) (?:eat(?:ing)?|hav(?:e|ing)|try(?:ing)?)\b/g,
      " ",
    )
    .replace(
      /\b(?:made|prepared) (?:with|from|of) (?:fermented |ground |fresh )?(?:rice|lentil|wheat|gram|millet)(?: and (?:rice|lentil|gram))? (?:batter|flour|dough)\b/g,
      " ",
    );
  const { query, unresolved } = dishRequest(
    dishText,
    quantityWords,
    vocab?.words,
  );
  if (query) filters.query = query;
  const specific = Boolean(
    query ||
    named ||
    money ||
    eta ||
    rating ||
    filters.diet ||
    filters.veg_type ||
    filters.cuisine ||
    filters.max_spice !== undefined ||
    filters.min_spice ||
    /\b(breakfast|lunch|dinner|snack|cheap|quick|light|jaldi|recommend|suggest)\b/.test(
      s,
    ),
  );
  return {
    s,
    ...amounts,
    invalidSpice:
      levels.some((level) => level > 5 || level !== levels[0]) ||
      (levels[0] > 0 && !!cleaned.match(noSpice)),
    negatedDish: [
      ...cleaned.matchAll(
        /\b(?:no|without|avoid|skip|not|don't want|do not want)\s+(?:any\s+)?([a-z]+)\b/g,
      ),
    ].some((m) => query.split(" ").includes(m[1]) || m[1] === "chowmein"),
    greeting: !s && /[a-z]/i.test(text),
    filters,
    limit,
    budgetLabel: money
      ? (/under|below|less than|se kam/.test(money[0])
          ? "under ₹"
          : "up to ₹") + money[2]
      : null,
    named,
    unknownRestaurant,
    unresolved,
    specific,
    cheap: /cheap|sasta/.test(s),
    quick: /fast|quick|jaldi/.test(s),
    question,
    browse:
      question ||
      /^(?:please )?(find|show|search|recommend|suggest|list|what|options|any)\b/.test(
        s,
      ) ||
      (/\b(?:recommend|suggest)\b/.test(s) &&
        !/\b(?:add|order|buy|get me)\b/.test(s)),
  };
}
