import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: './',
  clearScreen: false,
  build: {
    rollupOptions: {
      input: {
        launcher: resolve(__dirname, 'launcher.html'),
        board: resolve(__dirname, 'index.html'),
        editor: resolve(__dirname, 'editor.html'),
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/backend-rs/**', '**/runtime/**', '**/cloud-server/**'],
    },
  },
});
