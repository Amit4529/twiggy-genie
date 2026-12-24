export async function message(h, token, text) {
  const response = await h.post("/api/chat", { text }, token);
  const body = await response.text();
  if (!response.ok) throw new Error(body);
  const events = body
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  return {
    ...events.at(-1).result,
    tools: events.filter((e) => e.tool).map((e) => e.tool),
    stream: events.map((e) => e.delta ?? "").join(""),
  };
}
