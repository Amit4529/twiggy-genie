import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { tools } from "./tools.js";
import { commerce } from "../commerce.js";
import { publicError } from "../errors.js";
export function mcpEndpoint(db) {
  return async (req, res) => {
    const server = new McpServer({ name: "twiggy", version: "1.0.0" });
    for (const [name, spec] of Object.entries(tools)) {
      server.registerTool(name, spec, async (input) => {
        try {
          const data = commerce(
            db,
            req.uid,
            name,
            spec.inputSchema.parse(input),
          );
          return {
            content: [{ type: "text", text: JSON.stringify(data) }],
            structuredContent: data,
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(publicError(e)) }],
          };
        }
      });
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
}
