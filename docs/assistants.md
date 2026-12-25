# Connect an assistant to Twiggy

Use a fictional member account for demos. A linked app shares the member’s cart, order history and delivery preferences. A token from `POST /api/eval/token` creates an independent sandbox user. Never paste credentials into chat or commit them to a configuration file.

## Public endpoint

Use `https://twiggy.amitraj.tech/mcp` with Streamable HTTP. For a temporary evaluation identity, follow the [Inspector walkthrough](../README.md#get-a-fresh-test-token). For a personal cart, sign in to [Twiggy](https://twiggy.amitraj.tech/#assistants) and connect a trusted client.

If you used the old Northflank address, sign in again at [twiggy.amitraj.tech](https://twiggy.amitraj.tech/#assistants) with the same member account. Update the MCP URL in your client and reconnect with OAuth or issue a new personal token. Your member order history stays with your account. Guest sessions stay on the domain where they started.

| Permission | Tools |
| --- | --- |
| Read only | `search_restaurants`, `get_menu`, `view_cart`, `list_orders`, `track_order` |
| Read and order | All five read tools plus `add_to_cart`, `edit_cart`, `preview_order`, `place_order` and `cancel_order` |
| Evaluation token | All ten above and `manage_budget` in an independent sandbox |

## Try a local client

1. Follow the [local setup](../README.md#run-locally). Open [AI assistants](http://127.0.0.1:4310/#assistants) and sign in. You can also choose **Account → Connect AI assistants**.
2. Select **Check endpoint** to check the authentication challenge and discovery documents from this browser. Keep the same host throughout. Localhost and 127.0.0.1 use separate browser cookies and resource URLs.
3. Choose **Other MCP client**. Select **Read only** to browse menus, the cart and past orders including delivery addresses. Select **Read and order** to also edit the cart, request checkout and cancel eligible orders. Neither permission allows changes to the saved budget. Use Twiggy for those changes.
4. Select an expiry of 1, 7 or 30 days. Copy the new token once and select **Test token** to verify tool discovery. Twiggy stores only the token digest. If you lose a token, revoke the connection and issue a new one.
5. Use Streamable HTTP at `http://127.0.0.1:4310/mcp`. Configure a private `Authorization` header with `Bearer <token>` on a personal client such as MCP Inspector. Never share one member credential with an entire team.
6. For Cursor, add the following entry to your personal MCP configuration. Merge with your existing servers. Reload the client and follow its OAuth prompt. See the [client configuration reference](https://cursor.com/docs/context/mcp).

```json
{
  "mcpServers": {
    "twiggy": { "url": "http://127.0.0.1:4310/mcp" }
  }
}
```

## Try an order

With **Read and order**, ask your assistant to preview a vegetarian meal within budget. Check the items, quantity, restaurant, total, delivery address and ETA. Confirm in the same chat. The assistant should report the order ID and status only after placement succeeds.

The client calls `preview_order` and shows that result. After a new, explicit yes it sends the single-use `confirmation_id`, the exact `confirmed_total` in rupees and `user_confirmation` set to `confirm` to `place_order`. Above ₹2,000 the first call returns a fresh ID. Show the total again and collect a second yes before sending the new ID, the same total and `confirm_again`. A preview expires after five minutes. Cart edits, a new preview or revocation invalidate it.

The assistant is trusted to collect each decision. Grant order permission only to a trusted client. A browser review is also available in Twiggy. Connections created before this change keep their browser-only approval policy. To switch, revoke that connection, reconnect with **Read and order** and refresh the client's tool list. For a manual token, issue a new token and replace the old credential in your client.

Open **AI assistants → Refresh** to see recent activity. Select **Revoke → Revoke now** to retire the access and refresh credentials and cancel any pending review for that connection. Sign-out ends the browser session. It leaves connected apps active.

## Connect cloud assistants after deploying

Set `PUBLIC_ORIGIN` to the exact HTTPS origin without a trailing slash. Set `SECURE_COOKIE=1` and follow the [release checklist](release.md). Keep rate limiting, HTTPS and per-user credentials enabled. Ensure the reverse proxy forwards the authorization header, the discovery routes and OAuth endpoints. Use a personal sandbox for the public evaluation route.

- **ChatGPT** — On an eligible workspace, go to Plugins, add a custom MCP server, enter your deployed URL ending in `/mcp` and select OAuth with dynamic client registration. Sign in to Twiggy, review the callback and choose the requested permission. See [OpenAI connection setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) and [authentication](https://developers.openai.com/plugins/build/auth).
- **Claude** — Under Connectors add a custom connector, enter the deployed URL and select OAuth with automatic registration. A personal token can also be entered with the API key option that sends an Authorization bearer header. Paste only the token in that field. See [Claude’s remote connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
- **Additional clients** — The server accepts the configured HTTPS callbacks and loopback clients using explicit ports. Add only exact trusted HTTPS callback URLs to `MCP_REDIRECT_URIS`, separated by commas, and restart the service. Wildcards, query parameters and fragments are unsupported. Use DCR with S256 PKCE. Client ID Metadata Documents are not implemented.

## Verify a deployment

From an independent network, substitute the deployment address below and run the check from the repository root.

```powershell
npm run test:mcp -- https://twiggy.amitraj.tech/mcp
```

Without an argument the check targets the default local service. It verifies the authentication challenge and metadata, creates two disposable one-hour evaluation identities, checks all eight mandatory schemas, filters a menu and previews one isolated test cart. It never calls place_order. The script writes two test identities to the target database and requires the seeded Twiggy data.

Run `npm run test:assistants` locally to exercise sign-in, consent, privilege limits, member checkout and revocation with Chrome and the official MCP SDK. A successful local run cannot establish that a third-party account has access to a particular connector. Complete a real client walkthrough after publication.
