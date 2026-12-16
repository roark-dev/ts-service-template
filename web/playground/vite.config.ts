import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// A local-only sandbox: `npm run playground`. It is not part of `npm run build`,
// so nothing here ships. It renders the real components and tokens from web/src.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [tailwindcss(), react()],
  server: { port: 5174, strictPort: true },
});
