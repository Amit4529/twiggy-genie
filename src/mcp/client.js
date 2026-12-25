import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Problem } from "../errors.js";
export async function connect(url, token) {
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: {
        redirect: "error",
        headers: { Authorization: "Bearer " + token },
      },
    }),
  );
  return client;
}
export async function callTool(client, name, args = {}) {
  const out = await client.callTool({ name, arguments: args });
  if (out.isError) {
    const text = out.content[0].text;
    let issue;
    try {
      issue = JSON.parse(text);
    } catch {}
    throw new Problem(
      issue?.code ?? "TOOL",
      issue?.message ?? "Check the requested details and try again.",
    );
  }
  return out.structuredContent;
}
