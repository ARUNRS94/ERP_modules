import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["modules/*/test/**/*.test.ts", "examples/**/*.test.ts", "app/**/*.test.ts"],
    // Each test file starts its own in-memory Postgres (PGlite), which takes a moment.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
