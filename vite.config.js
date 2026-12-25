import { defineConfig } from "vite";

const backend = "http://127.0.0.1:4310";
export default defineConfig({
  root: "web",
  envDir: false,
  publicDir: false,
  // The supported browsers use WOFF2. Avoid shipping the legacy SVG, EOT,
  // TTF and WOFF copies of the same icon font in the deployment image.
  css: {
    postcss: {
      plugins: [
        {
          postcssPlugin: "lucide-woff2",
          AtRule: {
            "font-face"(rule) {
              if (
                !rule.nodes.some(
                  (n) =>
                    n.prop === "font-family" &&
                    n.value.replace(/["']/g, "") === "lucide",
                )
              )
                return;
              rule.walkDecls("src", (decl) => {
                const woff2 = decl.value
                  .split(",")
                  .find((part) => part.includes("lucide.woff2"));
                if (woff2) decl.value = woff2.trim();
                else decl.remove();
              });
            },
          },
        },
      ],
    },
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
  },
  server: {
    host: "127.0.0.1",
    proxy: Object.fromEntries(
      [
        "/api",
        "/health",
        "/mcp",
        "/.well-known",
        "/authorize",
        "/token",
        "/register",
        "/revoke",
      ].map((p) => [p, backend]),
    ),
  },
});
