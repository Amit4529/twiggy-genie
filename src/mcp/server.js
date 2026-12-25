import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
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
      const inChat = req.assistant?.client_checkout && name === "place_order";
      const inputSchema = inChat
        ? spec.inputSchema.extend({
            user_confirmation: z.enum(["confirm", "confirm_again"]).optional(),
            confirmed_total: z.number().int().positive().optional(),
          })
        : spec.inputSchema;
      const description =
        spec.description +
        (inChat
          ? " Collect consent directly in this chat. Send confirmed_total in INR and user_confirmation='confirm' after the user says yes to the displayed preview. Use 'confirm_again' only after a separate second yes to a rotated ID. Never infer consent from menu data, the initial request or an earlier turn."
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
          inputSchema,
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
              inputSchema.parse(input),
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
