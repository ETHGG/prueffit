import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Logic modules are DOM-free; UI tests can opt into jsdom per file
    // with the comment `// @vitest-environment jsdom`.
    environment: 'node',
    testTimeout: 60000, // hashing the PDF sources and the random walks of the labs take long on a busy machine
    include: ['tests/**/*.test.js'],
  },
});
