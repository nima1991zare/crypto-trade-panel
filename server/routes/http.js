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

/** Anthropic's edge answers 403 "Request not allowed" when the request comes
 *  from an unsupported region — i.e. the VPN/proxy is off or Node bypassed it. */
export function isRegionBlock(err) {
  return err?.status === 403 && /request not allowed|forbidden/i.test(String(err?.message || ''));
}

const AUTH_HELP =
  'Anthropic rejected the request — most likely the API key in your .env file is wrong, ' +
  'expired, or the account has no credit. Check the key and try again.';

const REGION_HELP =
  'Anthropic blocked the request (403 "Request not allowed") — your IP appears to be in an ' +
  'unsupported region. Make sure your VPN/proxy is running and that HTTPS_PROXY points at it, ' +
  'then try again.';

export function errorText(err, fallbackMessage) {
  if (isRegionBlock(err)) return REGION_HELP;
  if (isAuthError(err)) return AUTH_HELP;
  return String(err?.message || fallbackMessage || 'Something went wrong');
}

export function failure(res, err, fallbackMessage) {
  if (isAuthError(err)) {
    return sendJson(res, 401, { error: errorText(err, fallbackMessage) });
  }
  return sendJson(res, 500, { error: errorText(err, fallbackMessage) });
}

/**
 * Answer a slow JSON endpoint without getting killed mid-flight.
 *
 * Long AI calls (image analysis, deep dives) can outlive both Node's 5-minute
 * per-request timeout and the browser's stalled-response timeout; either one
 * severs the socket and the UI sees a bare "Failed to fetch". This helper
 * commits a 200 immediately, writes a whitespace heartbeat every 10 s while
 * `work()` runs, then appends the JSON payload — JSON.parse ignores leading
 * whitespace. Because the status line is already on the wire, errors travel in
 * the body as { __error }; the client fetch wrapper re-throws them.
 */
export async function sendJsonHeartbeat(res, work, fallbackMessage) {
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.flushHeaders?.();
  const tick = setInterval(() => {
    if (!res.writableEnded) res.write(' ');
  }, 10_000);
  try {
    const value = await work();
    clearInterval(tick);
    if (!res.writableEnded) res.end(JSON.stringify(value));
  } catch (err) {
    clearInterval(tick);
    if (!res.writableEnded) res.end(JSON.stringify({ __error: errorText(err, fallbackMessage) }));
  }
}
