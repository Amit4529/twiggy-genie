import { createGroq, serverKey, MODEL } from "../src/agent/provider.ts";
import { launch } from "../tests/harness.js";
import { message } from "../tests/request.js";
import { chat } from "../src/http/chat.js";
import assert from "node:assert/strict";

// One explicitly requested synthetic chat. Never reads, edits or submits a user's cart.
if (!serverKey()) {
  console.error(
    "Missing GROQ_API_KEY. Set it in the project .env and run npm run test:groq.",
  );
  process.exitCode = 1;
} else {
  process.env.STREAM_DELAY = "0";
  const provider = createGroq({ key: serverKey });
  const h = await launch((db) => chat(db, provider));
  try {
    const token = await h.issue({
      city: "Bengaluru",
      diet: "veg",
      budget: 500,
    });
    const result = await message(
      h,
      token,
      "I fancy a crispy South Indian crepe made from fermented rice batter. Which ones are available?",
    );
    if (result.engine !== "groq")
      throw Error(
        "Groq check failed (" +
          (result.engine ?? "no result") +
          "). Check your Free plan, key, network and model access.",
      );
    assert.equal(result.kind, "options");
    assert.ok(
      result.options.every(
        (d) => /dosa/i.test(d.name) && d.price <= 500 && d.veg_type === "veg",
      ),
    );
    assert.ok(!result.tools.includes("place_order"));
    console.log(
      MODEL +
        " passed with " +
        result.options.length +
        " live menu matches. No order placed.",
    );
  } finally {
    await h.close();
  }
}
