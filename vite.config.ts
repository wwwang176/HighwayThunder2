import { defineConfig, type Plugin } from 'vite';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const ROOT = import.meta.dirname;

/**
 * The dev server taking the cars' bodies' views of the sphere from lab/occlusion-bake.html (POST /__occlusion?file=
 * models/<name>.occ.bin) into public/ - nothing else written.
 */
function occlusionWriter(): Plugin {
  return {
    name: 'occlusion-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__occlusion', (req, res) => {
        const file = new URL(req.url ?? '', 'http://x').searchParams.get('file') ?? '';
        if (req.method !== 'POST' || !/^models\/[a-z0-9-]+\.occ\.bin$/.test(file)) {
          res.statusCode = 400;
          res.end();
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          writeFile(resolve(ROOT, 'public', file), Buffer.concat(chunks)).then(
            () => res.end('ok'),
            (e) => {
              res.statusCode = 500;
              res.end(String(e));
            },
          );
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [occlusionWriter()],
  build: {
    // Rapier's compat build embeds its WASM as base64, so one large chunk is expected.
    chunkSizeWarningLimit: 6000,
    // Only the game is built; lab/ pages are development tools served by `vite`.
    rollupOptions: { input: resolve(ROOT, 'index.html') },
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
} as any);
