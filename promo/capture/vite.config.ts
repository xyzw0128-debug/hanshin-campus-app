// 홍보용 캡처 전용 서버: 학교 서버 프록시가 없고, 임시 폴더의 DB만 쓴다 (사용자의 .localdb 를 건드리지 않음)
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNodeLocalDb } from '../../src/db/nodeDriver';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export default defineConfig({
  root,
  configFile: false,
  cacheDir: path.join(os.tmpdir(), 'hs-capture-vite'),
  server: { port: 4199, strictPort: true, host: '127.0.0.1' },
  plugins: [
    react(),
    {
      name: 'capture-db',
      enforce: 'pre',
      // StrictMode는 개발 모드에서 초기화를 두 번 돌려 첫 화면이 비므로 캡처에서만 뺀다
      transform: (code, id) => (id.endsWith('/src/main.tsx') ? code.replace(/<\/?React\.StrictMode>/g, '') : undefined),
      transformIndexHtml: html => html.replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/, ''),
      configureServer(server) {
        const db = createNodeLocalDb({
          dir: fs.mkdtempSync(path.join(os.tmpdir(), 'hs-capture-db-')),
          migrationsDir: path.join(root, 'src/db/migrations'),
        });
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/')) return next();
          const send = (code: number, body: unknown) => {
            res.statusCode = code;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(body));
          };
          if (req.url !== '/api/localdb') return send(503, { error: 'offline capture' });
          const chunks: Buffer[] = [];
          req.on('data', c => chunks.push(c));
          req.on('end', async () => {
            try {
              const { method, args } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              if (method === 'query') send(200, { result: await db.query(args.account, args.sql, args.params) });
              else if (method === 'batch') send(200, { result: await db.batch(args.account, args.statements) });
              else if (method === 'changes') send(200, { result: await db.changes(args.since) });
              else send(400, { error: method });
            } catch (e: any) {
              console.error('DB', e?.message);
              send(500, { error: e?.message });
            }
          });
        });
      },
    },
  ],
});
