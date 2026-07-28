// ----------------------------------------------------------------- journal api
// CRUD for the trade journal. Extracted verbatim from vite.config.js.

import { addJournalEntry, deleteJournalEntry, listJournal, patchJournalEntry } from '../db.js';
import { failure, readJsonBody, sendJson } from './http.js';

export function journalApi() {
  return {
    name: 'nima-journal-api',
    configureServer(server) {
      server.middlewares.use('/api/journal', async (req, res, next) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          const id = decodeURIComponent(url.pathname.replace(/^\/+/, '').split('/')[0] || '');

          if (req.method === 'GET') return sendJson(res, 200, listJournal());

          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            return sendJson(res, 201, addJournalEntry(body));
          }

          if (req.method === 'PUT') {
            if (!id) return sendJson(res, 400, { error: 'Entry id is required' });
            const patch = await readJsonBody(req);
            const updated = patchJournalEntry(id, patch);
            if (!updated) return sendJson(res, 404, { error: 'Entry not found' });
            return sendJson(res, 200, updated);
          }

          if (req.method === 'DELETE') {
            if (!id) return sendJson(res, 400, { error: 'Entry id is required' });
            return sendJson(res, 200, deleteJournalEntry(id));
          }

          return next();
        } catch (err) {
          return failure(res, err, 'Journal operation failed');
        }
      });
    },
  };
}
