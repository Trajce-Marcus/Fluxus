import { defineConfig } from 'vitest/config';

export default defineConfig({
  // No .env here: a test never reaches a real server or sign-in.
  envDir: './test',
  test: { setupFiles: './test/setup.ts', testTimeout: 20_000 },
});
