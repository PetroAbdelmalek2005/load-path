import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Tests read TEST DATA code values (tests/fixtures), never src/data/code-values.json.
// Baher can change the real values without changing any test result (M4 step 0).
const testCodeValues = fileURLToPath(new URL('./tests/fixtures/code-values.test-data.json', import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: './',
  test: {
    include: ['tests/**/*.test.ts'],
    alias: [{ find: /^.*\/data\/code-values\.json$/, replacement: testCodeValues }],
  },
});
