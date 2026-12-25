// OAuth, links and browser sessions must agree on one HTTPS origin. Never
// infer it from a request's Host or X-Forwarded-Host headers.
function northflankOrigin(hosts) {
  const domains = (hosts || "")
    .toLowerCase()
    .split(/[,\s]+/)
    .filter(Boolean);
  if (domains.length !== 1 || !/^(?:[a-z0-9-]+\.)+code\.run$/.test(domains[0]))
    return;
  return "https://" + domains[0];
}

export function deploymentOrigin(env) {
  const space = (env.HF_SPACE_HOST || env.SPACE_HOST)?.split(",")[0].trim();
  const url =
    env.PUBLIC_ORIGIN ||
    (space ? "https://" + space : env.RENDER_EXTERNAL_URL) ||
    northflankOrigin(env.NF_HOSTS);
  if (!url && env.NODE_ENV !== "production") return;
  if (
    !url?.startsWith("https://") ||
    !URL.canParse(url) ||
    new URL(url).origin !== url
  )
    throw new Error(
      "Set PUBLIC_ORIGIN to the exact HTTPS origin without a path or trailing slash.",
    );
  return url;
}
