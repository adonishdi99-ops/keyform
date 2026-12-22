import { defineConfig } from "vitest/config";

// Tests run against the TypeScript sources (the "source" export condition), not dist/.
export default defineConfig({
  resolve: { conditions: ["source"] },
  ssr: { resolve: { conditions: ["source"] } },
  // Closing Chrome after the tests can take over 10 s (the default hookTimeout) on Windows.
  test: { include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 60_000 },
});
