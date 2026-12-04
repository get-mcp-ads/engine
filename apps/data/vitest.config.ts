import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: !process.env.DATABASE_URL_TEST,
  },
});
