import { defineConfig } from 'vitest/config';

// Frontend unit tests are plain JavaScript (no DOM, no JSX), so they run
// without the React/Tailwind build plugins from vite.config.js.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.js', 'seo/**/*.test.js'],
  },
});
