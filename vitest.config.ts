import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // npm test で .github の本文検査と tests/skill もまとめて回す（CI の build ジョブでも走る）。
    include: ["src/**/*.test.ts", ".github/**/*.test.mjs", "tests/skill/**/*.test.ts"],
    // src/core は DOM に触れない純粋関数のみなので、デフォルトの node 環境で足りる。
    globals: true,
  },
});
