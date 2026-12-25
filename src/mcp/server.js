import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { tools } from "./tools.js";
import { commerce } from "../commerce.js";
import { publicError } from "../errors.js";
import { allowed, readOnly, record } from "./links.js";
export function mcpEndpoint(db) {
  return async (req, res) => {
    const server = new McpServer({ name: "twiggy", version: "1.0.0" });
    for (const [name, spec] of Object.entries(tools)) {
      if (!allowed(req.assistant, name)) continue;
      const description =
        spec.description +
        (req.assistant && ["preview_order", "place_order"].includes(name)
          ? " Share approval_url with the account owner. Each confirmation ID needs approval in Twiggy as well as confirmation here. Never approve on the owner's behalf."
          : "");
      const authMetadata = req.assistant?.client
        ? {
            _meta: {
              securitySchemes: [
                {
                  type: "oauth2",
                  scopes: [readOnly(name) ? "twiggy.read" : "twiggy.order"],
                },
              ],
            },
          }
        : {};
      server.registerTool(
        name,
        {
          ...spec,
          ...authMetadata,
          description,
          annotations: {
            readOnlyHint: readOnly(name),
            destructiveHint: [
              "place_order",
              "edit_cart",
              "cancel_order",
              "manage_budget",
            ].includes(name),
            openWorldHint: false,
          },
        },
        async (input) => {
          try {
            const data = await commerce(
              db,
              req.uid,
              name,
              spec.inputSchema.parse(input),
              req.assistant,
            );
            return {
              content: [{ type: "text", text: JSON.stringify(data) }],
              structuredContent: data,
            };
          } catch (e) {
            if (req.assistant)
              await record(db, req.assistant.id, name, "blocked");
            return {
              isError: true,
              content: [{ type: "text", text: JSON.stringify(publicError(e)) }],
            };
          }
        },
      );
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
