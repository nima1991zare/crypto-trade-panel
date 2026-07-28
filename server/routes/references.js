// -------------------------------------------------------------- references api
// Upload/list/download/delete the playbook documents the analysis engine reads.
// Extracted verbatim from vite.config.js.

import fs from 'node:fs';
import path from 'node:path';

import { failure, readBody, sendJson } from './http.js';
import { REFERENCES_DIR } from './context.js';

export function referencesApi() {
  return {
    name: 'nima-references-api',
    configureServer(server) {
      try {
        fs.mkdirSync(REFERENCES_DIR, { recursive: true });
      } catch {
        /* ignore */
      }

      server.middlewares.use('/api/references', async (req, res, next) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          const raw = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
          const name = raw ? path.basename(raw) : ''; // basename() blocks path traversal
          const target = name ? path.join(REFERENCES_DIR, name) : null;

          if (req.method === 'GET') {
            if (!name) {
              const files = fs
                .readdirSync(REFERENCES_DIR)
                .filter((f) => {
                  try {
                    return fs.statSync(path.join(REFERENCES_DIR, f)).isFile();
                  } catch {
                    return false;
                  }
                })
                .map((f) => {
                  const s = fs.statSync(path.join(REFERENCES_DIR, f));
                  return { name: f, size: s.size, modified: s.mtime.toISOString() };
                })
                .sort((a, b) => new Date(b.modified) - new Date(a.modified));
              return sendJson(res, 200, files);
            }
            if (!fs.existsSync(target)) return sendJson(res, 404, { error: 'File not found' });
            res.statusCode = 200;
            res.setHeader('content-type', 'application/octet-stream');
            res.end(fs.readFileSync(target));
            return undefined;
          }

          if (req.method === 'POST' || req.method === 'PUT') {
            if (!name) return sendJson(res, 400, { error: 'A file name is required' });
            const existed = fs.existsSync(target);
            const body = await readBody(req);
            fs.writeFileSync(target, body);
            const s = fs.statSync(target);
            return sendJson(res, existed ? 200 : 201, {
              name,
              size: s.size,
              modified: s.mtime.toISOString(),
              updated: existed,
            });
          }

          if (req.method === 'DELETE') {
            if (!name) return sendJson(res, 400, { error: 'A file name is required' });
            if (fs.existsSync(target)) fs.unlinkSync(target);
            return sendJson(res, 200, { deleted: name });
          }

          return next();
        } catch (err) {
          return failure(res, err, 'Reference operation failed');
        }
      });
    },
  };
}
