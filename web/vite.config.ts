import { defineConfig } from "vite";
import { resolve } from "node:path";
import basicSsl from "@vitejs/plugin-basic-ssl";

// Relative base so the build can be served from any path (e.g. GitHub Pages).
// Cameras, location and WebXR only work on secure origins. `npm run dev:phone`
// serves over HTTPS with a self-signed certificate so a phone on the same
// network can open the prototype.
export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: mode === "phone" ? [basicSsl()] : [],
  server: mode === "phone" ? { host: true } : {},
  build: {
    target: "es2022",
    // Calcite's colours use light-dark(). Lowering it for older browsers
    // leaves every surface transparent, so only target browsers that have it.
    cssTarget: ["chrome123", "safari17.5", "firefox120"],
    rollupOptions: {
      input: {
        home: resolve(import.meta.dirname, "index.html"),
        lens: resolve(import.meta.dirname, "lens.html"),
        designer: resolve(import.meta.dirname, "designer.html"),
        cards: resolve(import.meta.dirname, "cards.html"),
      },
    },
  },
  test: { include: ["src/**/*.test.ts"] },
}));
