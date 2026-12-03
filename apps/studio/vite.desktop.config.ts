// UNVERIFIED: desktop frontend build. Same React app, desktop entry, relative asset base.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'desktop',
  base: './',
  plugins: [react()],
  server: { port: 5174, strictPort: true },
  build: {
    outDir: '../dist-desktop',
    emptyOutDir: true,
    target: 'es2022',
    // The app's CSP is `font-src 'self'`, which refuses `data:` fonts. Vite inlines small assets as data: URIs by default, which
    // would silently drop the small font subsets, so fonts are always emitted as files; other small assets keep Vite's default.
    assetsInlineLimit: (file) => (/\.woff2?$/i.test(file) ? false : undefined),
  },
});
