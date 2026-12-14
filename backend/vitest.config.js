import { defineConfig } from 'vitest/config';

// Keeps the backend test run independent of the frontend's vite.config.js
// in the parent folder.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.js'],
  },
});
