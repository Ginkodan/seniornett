import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // The Android client is a separate npm project so the production image
      // build is unaffected, but its pure modules are unit-tested here so the
      // repo keeps one test command.
      "@mobile": path.resolve(import.meta.dirname, "mobile/src"),
    },
  },
  test: {
    environment: "node",
    include: [
      "tests/unit/**/*.test.ts",
      "tests/chat/**/*.test.ts",
      "tests/quality/**/*.test.ts",
      "tests/device/**/*.test.ts",
    ],
    exclude: ["node_modules/**", ".next/**"],
    testTimeout: 60000,
    hookTimeout: 60000,
    pool: "forks",
  },
});
