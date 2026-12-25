import express from "express";
import { rateLimit } from "express-rate-limit";
import {
  createOAuthMetadata,
  mcpAuthRouter,
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import {
  InvalidClientMetadataError,
  InvalidRequestError,
  InvalidScopeError,
  InvalidTargetError,
  InvalidGrantError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { atomic } from "../db.js";
import { digest, secret } from "../auth.js";
import { check } from "../errors.js";
import { day, newLink, revokeLink } from "./links.js";

const callbacks = new Set([
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "https://claude.ai/api/mcp/auth_callback",
  "https://www.cursor.com/agents/mcp/oauth/callback",
  ...(process.env.MCP_REDIRECT_URIS || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean),
]);
const supported = ["twiggy.read", "twiggy.order"];
const authScopes = [...supported, "offline_access"];
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
function trustedCallback(uri) {
  const u = new URL(uri);
  if (
    u.username ||
    u.password ||
    uri.includes("#") ||
    u.search ||
    u.href !== uri
  )
    return false;
  return (
    (u.protocol === "https:" && callbacks.has(uri)) ||
    (loopback.has(u.hostname) &&
      ["http:", "https:"].includes(u.protocol) &&
      !!u.port)
  );
}
function requireTarget(resource, expected) {
  if (resource && resource.href !== expected)
    throw new InvalidTargetError("Use Twiggy's exact /mcp resource URL.");
}
function scopeOf(permission) {
  return permission === "order" ? supported.join(" ") : supported[0];
}
const badGrant = () =>
  new InvalidGrantError(
    "Expired, reused or incorrect grant. Reconnect in Twiggy.",
  );
async function tokens(db, id, access_token, permission, expires) {
  const refresh_token = "tr_" + secret();
  await db.run(
    "INSERT INTO oauth_refresh(hash,link) VALUES($1,$2)",
    digest(refresh_token),
    id,
  );
  return {
    access_token,
    token_type: "Bearer",
    refresh_token,
    expires_in: Math.min(3600, Math.floor((expires - Date.now()) / 1000)),
    scope: scopeOf(permission),
  };
}

function provider(db, origin) {
  const resource = origin + "/mcp";
  async function codeDetails(client, code) {
    const row = await db.get(
      "SELECT * FROM oauth_codes WHERE hash=$1 AND client=$2 AND expires>$3 FOR UPDATE",
      digest(code),
      client.client_id,
      Date.now(),
    );
    if (!row) throw badGrant();
    const data = JSON.parse(row.params);
    if (data.resource !== resource) throw badGrant();
    return { ...data, owner: row.owner };
  }
  return {
    clientsStore: {
      async getClient(id) {
        const row = await db.get(
          "SELECT metadata FROM oauth_clients WHERE id=$1",
          id,
        );
        return row && JSON.parse(row.metadata);
      },
      async registerClient(info) {
        const { redirect_uris, client_id, client_secret } = info;
        if (
          !redirect_uris.length ||
          redirect_uris.length > 8 ||
          !redirect_uris.every(trustedCallback) ||
          !["none", "client_secret_post", undefined].includes(
            info.token_endpoint_auth_method,
          ) ||
          info.grant_types?.some(
            (g) => !["authorization_code", "refresh_token"].includes(g),
          ) ||
          info.response_types?.some((t) => t !== "code")
        )
          throw new InvalidClientMetadataError(
            "Use an approved HTTPS callback or an explicit loopback port with authorization code and PKCE.",
          );
        const metadata = {
          client_id,
          redirect_uris,
          client_name: info.client_name?.trim().slice(0, 60) || "MCP client",
          client_secret: client_secret && digest(client_secret),
          client_secret_expires_at: info.client_secret_expires_at,
        };
        await db.run(
          "INSERT INTO oauth_clients VALUES($1,$2,$3)",
          client_id,
          JSON.stringify(metadata),
          Date.now(),
        );
        return {
          ...info,
          token_endpoint_auth_method: client_secret
            ? "client_secret_post"
            : "none",
        };
      },
    },
    async authorize(client, params, res) {
      requireTarget(params.resource, resource);
      if (
        !trustedCallback(params.redirectUri) ||
        !/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge) ||
        (params.state?.length ?? 0) > 2048
      )
        throw new InvalidRequestError(
          "Invalid redirect, state or PKCE challenge.",
        );
      if (params.scopes.some((s) => !authScopes.includes(s)))
        throw new InvalidScopeError("Unsupported scope.");
      const ticket = secret(),
        browser = secret(),
        now = Date.now();
      const request = {
        label: client.client_name,
        redirect: params.redirectUri,
        state: params.state,
        challenge: params.codeChallenge,
        resource,
        mayOrder:
          !params.scopes.length || params.scopes.includes("twiggy.order"),
      };
      await db.run("DELETE FROM oauth_requests WHERE expires<=$1", now);
      await db.run("DELETE FROM oauth_codes WHERE expires<=$1", now);
      await db.run(
        "DELETE FROM oauth_clients WHERE created<$1 AND id NOT IN (SELECT client FROM oauth_requests UNION SELECT client FROM oauth_codes UNION SELECT client FROM assistant_links WHERE client IS NOT NULL AND expires>$2)",
        now - day * 90,
        now,
      );
      await db.run(
        "INSERT INTO oauth_requests(hash,browser,client,params,expires) VALUES($1,$2,$3,$4,$5)",
        digest(ticket),
        digest(browser),
        client.client_id,
        JSON.stringify(request),
        now + 600000,
      );
      res.cookie("twiggy_consent", browser, {
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "lax",
        path: "/api/connections",
        maxAge: 600000,
      });
      res.redirect(303, origin + "/#authorize=" + ticket);
    },
    async challengeForAuthorizationCode(client, code) {
      return (await codeDetails(client, code)).challenge;
    },
    exchangeAuthorizationCode(client, code, verifier, redirect, requested) {
      requireTarget(requested, resource);
      return atomic(db, async () => {
        const data = await codeDetails(client, code);
        if (data.redirect !== redirect) throw badGrant();
        await db.run("DELETE FROM oauth_codes WHERE hash=$1", digest(code));
        const link = await newLink(
          db,
          data.owner,
          data.label,
          data.permission,
          resource,
          client.client_id,
        );
        return tokens(db, link.id, link.token, data.permission, link.expires);
      });
    },
    async exchangeRefreshToken(client, refresh, scopes, requested) {
      requireTarget(requested, resource);
      const result = await atomic(db, async () => {
        const hash = digest(refresh);
        const row = await db.get(
          `SELECT l.*,r.used FROM oauth_refresh r JOIN assistant_links l ON l.id=r.link
          WHERE r.hash=$1 AND l.client=$2 AND l.resource=$3 AND l.revoked IS NULL AND l.expires>$4 FOR UPDATE OF l,r`,
          hash,
          client.client_id,
          resource,
          Date.now() + 1000,
        );
        if (!row) throw badGrant();
        if (row.used) {
          await revokeLink(db, row.id, row.owner);
          return null;
        }
        if (
          scopes &&
          scopes
            .filter((s) => s !== "offline_access")
            .sort()
            .join(" ") !== scopeOf(row.permission).split(" ").sort().join(" ")
        )
          throw new InvalidScopeError("Reauthorize to change permissions.");
        const access = "tw_" + secret();
        await db.run("UPDATE oauth_refresh SET used=1 WHERE hash=$1", hash);
        await db.run(
          "UPDATE assistant_links SET credential=$1,access_until=$2 WHERE id=$3",
          digest(access),
          Math.min(row.expires, Date.now() + 3600000),
          row.id,
        );
        return tokens(db, row.id, access, row.permission, row.expires);
      });
      // Commit the revocation before reporting a replayed refresh token.
      if (!result) throw badGrant();
      return result;
    },
    async revokeToken(client, { token }) {
      await atomic(db, async () => {
        const hash = digest(token);
        const row = await db.get(
          `SELECT id,owner FROM assistant_links WHERE client=$1 AND revoked IS NULL AND
          (credential=$2 OR id IN (SELECT link FROM oauth_refresh WHERE hash=$3))`,
          client.client_id,
          hash,
          hash,
        );
        if (row) await revokeLink(db, row.id, row.owner);
      });
    },
  };
}

export function consent(db, req, ticket, decision) {
  const browser = req
    .get("cookie")
    ?.match(/(?:^|;\s*)twiggy_consent=([\w-]+)/)?.[1];
  const hash = digest(ticket);
  return atomic(db, async () => {
    const row =
      browser &&
      (await db.get(
        "SELECT * FROM oauth_requests WHERE hash=$1 AND browser=$2 AND expires>$3 FOR UPDATE",
        hash,
        digest(browser),
        Date.now(),
      ));
    check(
      row,
      "CONSENT",
      "This request expired or belongs to another browser. Reconnect from your assistant.",
      409,
    );
    const data = JSON.parse(row.params);
    check(
      data.resource === req.mcpOrigin + "/mcp" &&
        trustedCallback(data.redirect),
      "CONSENT",
      "Restart from the original server.",
      409,
    );
    if (!decision) {
      await db.run(
        "UPDATE oauth_requests SET session=$1 WHERE hash=$2",
        digest(req.token),
        hash,
      );
      return {
        label: data.label,
        callback: data.redirect,
        mayOrder: data.mayOrder,
      };
    }
    check(
      row.session === digest(req.token),
      "CONSENT",
      "Review the request again in this account.",
      409,
    );
    const url = new URL(data.redirect);
    if (data.state !== undefined) url.searchParams.set("state", data.state);
    url.searchParams.set("iss", req.mcpOrigin + "/");
    if (decision === "deny") url.searchParams.set("error", "access_denied");
    else {
      check(
        decision !== "order" || data.mayOrder,
        "SCOPE",
        "This client only requested read access.",
        403,
      );
      const code = secret();
      await db.run(
        "INSERT INTO oauth_codes VALUES($1,$2,$3,$4,$5)",
        digest(code),
        req.uid,
        row.client,
        JSON.stringify({ ...data, permission: decision }),
        Date.now() + 60000,
      );
      url.searchParams.set("code", code);
    }
    await db.run("DELETE FROM oauth_requests WHERE hash=$1", hash);
    return { redirect: url.href };
  });
}

function routerFor(db, origin) {
  const options = {
    provider: provider(db, origin),
    issuerUrl: new URL(origin),
    resourceServerUrl: new URL("/mcp", origin),
    scopesSupported: supported,
    resourceName: "Twiggy Genie",
    clientRegistrationOptions: {
      clientSecretExpirySeconds: 0,
      rateLimit: false,
    },
    authorizationOptions: { rateLimit: false },
    tokenOptions: { rateLimit: false },
    revocationOptions: { rateLimit: false },
  };
  const router = express.Router();
  router.get("/.well-known/oauth-authorization-server", (_, res) =>
    res.set("Access-Control-Allow-Origin", "*").json({
      ...createOAuthMetadata(options),
      scopes_supported: authScopes,
      authorization_response_iss_parameter_supported: true,
    }),
  );
  router.get("/.well-known/oauth-protected-resource", (_, res) =>
    res.set("Access-Control-Allow-Origin", "*").json({
      resource: origin + "/mcp",
      authorization_servers: [origin + "/"],
      scopes_supported: supported,
      resource_name: "Twiggy Genie",
    }),
  );
  router.use("/authorize", (req, res, next) => {
    // Include issuer on SDK-generated OAuth error redirects too.
    const redirect = res.redirect.bind(res);
    res.redirect = (status, url) => {
      if (status === 302) {
        const target = new URL(url);
        target.searchParams.set("iss", origin + "/");
        return redirect(status, target.href);
      }
      return redirect(status, url);
    };
    next();
  });
  router.use(
    ["/token", "/revoke"],
    express.urlencoded({ extended: false, limit: "16kb" }),
    (req, res, next) => {
      // The SDK compares client secrets directly. Only digests reach that comparison.
      if (typeof req.body?.client_secret === "string")
        req.body.client_secret = digest(req.body.client_secret);
      if (
        req.body?.grant_type === "authorization_code" &&
        (typeof req.body.code_verifier !== "string" ||
          !/^[\w.~-]{43,128}$/.test(req.body.code_verifier))
      )
        return res.status(400).json({ error: "invalid_grant" });
      next();
    },
  );
  router.use(mcpAuthRouter(options));
  return router;
}

export function oauthRoutes(app, db) {
  const configured = process.env.PUBLIC_ORIGIN;
  if (
    configured &&
    (new URL(configured).origin !== configured ||
      !configured.startsWith("https://"))
  )
    throw new Error(
      "PUBLIC_ORIGIN must be the exact HTTPS origin, without a path or trailing slash.",
    );
  const routers = new Map();
  // One shared quota per address across both loopback aliases and all requests.
  const quota = (windowMs, limit) =>
    rateLimit({
      windowMs,
      limit,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "temporarily_unavailable" },
    });
  app.use("/register", quota(3600000, 20));
  app.use(["/authorize", "/token", "/revoke"], quota(900000, 120));
  app.use((req, res, next) => {
    const port = req.socket.localPort;
    const host = req.hostname === "localhost" ? "localhost" : "127.0.0.1";
    req.mcpOrigin = configured || "http://" + host + ":" + port;
    if (
      !/^\/(?:\.well-known\/oauth-[\w-]+(?:\/mcp)?|register|authorize|token|revoke)\/?$/.test(
        req.path,
      )
    )
      return next();
    res.set("Cache-Control", "no-store");
    if (!routers.has(req.mcpOrigin))
      routers.set(req.mcpOrigin, routerFor(db, req.mcpOrigin));
    return routers.get(req.mcpOrigin)(req, res, next);
  });
}
