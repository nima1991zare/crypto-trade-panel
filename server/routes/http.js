// ----------------------------------------------------------- http utilities
// Small request/response helpers shared by every route module.
// Extracted verbatim from vite.config.js.

export function sendJson(res, code, data) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(data));
}

export function readBody(req, { limitBytes = 30 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJsonBody(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('Request body was not valid JSON');
  }
}

export function isAuthError(err) {
  const msg = String(err?.message || '');
  return (
    err?.status === 401 || err?.status === 403 || /api[- ]?key|authentication|credit balance/i.test(msg)
  );
}

export function failure(res, err, fallbackMessage) {
  if (isAuthError(err)) {
    return sendJson(res, 401, {
      error:
        'Anthropic rejected the request — most likely the API key in your .env file is wrong, ' +
        'expired, or the account has no credit. Check the key and try again.',
    });
  }
  return sendJson(res, 500, {
    error: String(err?.message || fallbackMessage || 'Something went wrong'),
  });
}
