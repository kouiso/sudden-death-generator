import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // .github の本文検査と tests/skill の両方を CI の npm test でまとめて回す。
    include: ["src/**/*.test.ts", ".github/**/*.test.mjs", "tests/skill/**/*.test.ts"],
    // src/core は DOM に触れない純粋関数のみなので、デフォルトの node 環境で足りる。
    globals: true,
  },
});
