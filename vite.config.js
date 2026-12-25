import { defineConfig } from "vite";

const backend = "http://127.0.0.1:4310";
export default defineConfig({
  root: "web",
  envDir: false,
  publicDir: false,
  build: {
    outDir: "../dist",
    emptyOutDir: false,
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
