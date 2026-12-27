import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** What the private page is, for search in the owner's own artifacts. It names no chat. */
const ABOUT =
  'A private, read-only board of the owner’s Claude Code chats: each chat’s state, plan progress, latest reply and what waits for an answer, with sub-chats drawn as a tree. Also called Chat Tracker, session dashboard or task tracker.';

export default defineConfig(({ mode }) => {
  // `--mode cloud` builds the private page: a claude.ai artifact, served from a path of its own.
  const cloud = mode === 'cloud';
  return {
    plugins: [
      react(),
      cloud && {
        name: 'about-the-private-page',
        transformIndexHtml: (html: string) =>
          html.replace('</title>', `</title>\n    <meta name="claude:search" content="${ABOUT}" />`),
      },
    ],
    base: cloud ? './' : '/',
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { proxy: { '/api': 'http://localhost:3484' } },
    build: { outDir: cloud ? 'dist-cloud' : 'dist', emptyOutDir: true },
  };
});
