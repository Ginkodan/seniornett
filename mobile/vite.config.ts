import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite";

// The app reuses the Next project's design tokens, UI primitives, i18n and
// crypto modules directly from ../src, so no component or key schedule is
// duplicated between the tablet and the phone.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "../src"),
      "@mobile": path.resolve(import.meta.dirname, "src"),
    },
  },
  server: {
    // Needed because the aliases above point outside the Vite root.
    fs: { allow: [".", ".."] },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
