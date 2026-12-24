import { createGroq } from "../src/agent/provider.ts";
import { chat } from "../src/http/chat.js";
import { launch } from "./harness.js";
import { message } from "./request.js";

export function answer(overrides = {}) {
  const plan = {
    intent: "search",
    dish: "",
    cuisine: "",
    diet: "",
    exclude: [],
    maxTotal: 0,
    minutes: 0,
    portions: 0,
    position: 0,
    sort: "",
    spice: "",
    reply: "",
    ...overrides,
  };
  return Response.json({
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(plan) } },
    ],
  });
}

export async function withModel(t, answers, profile = {}) {
  const requests = [];
  const provider = createGroq({
    key: () => "fixture-only",
    transport: async (url, options) => {
      requests.push(JSON.parse(options.body));
      return answers.shift() ?? new Response("", { status: 503 });
    },
  });
  const h = await launch((db) => chat(db, provider));
  t.after(h.close);
  const token = await h.issue({
    city: "Bengaluru",
    diet: "veg",
    budget: 1000,
    address: "private-flat-19",
    ...profile,
  });
  const say = (text) => message(h, token, text);
  const tool = async (name, args = {}) =>
    (await h.post("/api/tools/" + name, args, token)).json();
  return { h, token, say, tool, requests };
}
