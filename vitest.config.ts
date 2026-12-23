import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/src/**/*.test.ts", "evals/**/*.test.ts"],
    testTimeout: 30000,
  },
});
