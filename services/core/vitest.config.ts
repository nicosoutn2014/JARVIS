import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Redirects JARVIS_DATA_DIR so no test can write into the developer's real
    // Application Support folder. See vitest.setup.ts.
    setupFiles: ['./vitest.setup.ts'],
    globals: true,
  },
});
