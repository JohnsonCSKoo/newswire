import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: { '@core': src('core'), '@features': src('features'), '@ui': src('ui') },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.ts', 'entrypoints/**/*.test.{ts,tsx}'],
    environment: 'node',
    // Parser/DOM tests opt in per file with: // @vitest-environment jsdom
    globals: false,
  },
});
