import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Logic modules are DOM-free; UI tests can opt into jsdom per file
    // with the comment `// @vitest-environment jsdom`.
    environment: 'node',
    testTimeout: 20000, // hashing the PDF sources takes a few seconds on a busy machine
    include: ['tests/**/*.test.js'],
  },
});
