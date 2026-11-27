import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));

// base: './' — работи и в GitHub Pages (/avto-dnevnik/), и на собствен домейн.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: here('./index.html'),
        test: here('./test.html'),
      },
    },
  },
  test: {
    environment: 'node',
  },
});
