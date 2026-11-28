import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({build:{rollupOptions:{input:{background:resolve('src/background.ts'),content:resolve('src/content.ts'),popup:resolve('popup.html'),options:resolve('options.html'),export:resolve('export.html')},output:{entryFileNames:'[name].js',chunkFileNames:'[name].js'}}}});
