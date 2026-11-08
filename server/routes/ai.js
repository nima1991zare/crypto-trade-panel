// -------------------------------------------------------------- AI plumbing
// .env loading, the Anthropic client, model selection and the structured-output
// call with graceful degradation. Extracted verbatim from vite.config.js.

import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { fetch as undiciFetch, ProxyAgent } from 'undici';

import { recordSpend } from '../db.js';
import { isAuthError } from './http.js';

export const ROOT = process.cwd();
const PLACEHOLDER = 'paste-your-key-here';

// Both naming conventions are accepted so overrides in .env work either way.
export const MODEL = process.env.NIMA_MODEL || process.env.ANTHROPIC_MODEL || 'claude-opus-4-8';
export const FAST_MODEL =
  process.env.NIMA_MODEL_FAST || process.env.ANTHROPIC_FAST_MODEL || 'claude-haiku-4-5';
let fastModelUnavailable = false;

/** The /api/spend endpoint reports the fast model only while it actually works. */
export function isFastModelUnavailable() {
  return fastModelUnavailable;
}

// The reference library is ~18k tokens. Caching it for an hour instead of the
// default five minutes means a scanning session pays the write cost once.
let longCacheUnavailable = false;
export function cacheControl() {
  return longCacheUnavailable ? { type: 'ephemeral' } : { type: 'ephemeral', ttl: '1h' };
}

export const KEY_HELP =
  'No Anthropic API key found. Open the .env file in the project folder and set ' +
  'ANTHROPIC_API_KEY=your-key (get one at console.anthropic.com), then just press Analyze ' +
  'again — no restart needed.';

/**
 * Parse .env into process.env on *every* request so a freshly pasted key works
 * without restarting the dev server. Deliberately dependency-free.
 */
export function loadDotEnv() {
  try {
    const raw = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch {
    /* no .env yet — that's fine */
  }
}

export function hasUsableApiKey() {
  const k = (process.env.ANTHROPIC_API_KEY || '').trim();
  return Boolean(k) && k !== PLACEHOLDER && k.length > 12;
}

// Node ignores the Windows system proxy and HTTP(S)_PROXY env vars by default,
// so on machines that reach the internet through a local VPN/proxy every direct
// request to api.anthropic.com is sent from the real IP and rejected with
// 403 "Request not allowed". Route the SDK through the proxy when one is set.
function proxyUrl() {
  return (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    ''
  ).trim();
}

let client = null;
let clientKey = null;
let clientProxy = null;
export function getClient() {
  const key = (process.env.ANTHROPIC_API_KEY || '').trim();
  const proxy = proxyUrl();
  if (!client || clientKey !== key || clientProxy !== proxy) {
    const options = { apiKey: key };
    if (proxy) {
      const dispatcher = new ProxyAgent(proxy);
      options.fetch = (url, init) => undiciFetch(url, { ...init, dispatcher });
    }
    client = new Anthropic(options);
    clientKey = key;
    clientProxy = proxy;
  }
  return client;
}

// -------------------------------------------------------------- model plumbing

export function resolveModel(cheap) {
  if (cheap && !fastModelUnavailable) return FAST_MODEL;
  return MODEL;
}

export function collectText(message) {
  return (message?.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

export function extractJson(text) {
  const trimmed = String(text || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      /* fall through */
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      /* fall through */
    }
  }
  throw new Error('The model did not return usable JSON. Try again.');
}

export class RefusalError extends Error {
  constructor(message) {
    super(message);
    this.refusal = true;
  }
}

/**
 * Structured-output call with graceful degradation:
 *   1. json_schema output + adaptive thinking
 *   2. json_schema output, no thinking
 *   3. plain text with the schema pasted into the prompt, then JSON extraction
 * Also downgrades to the main model if the cheap model is unavailable.
 */
export async function callJson({
  system,
  messages,
  schema,
  maxTokens = 16000,
  label = 'analysis',
  cheap = false,
}) {
  const anthropic = getClient();
  const plans = [
    { structured: true, thinking: true },
    { structured: true, thinking: false },
    { structured: false, thinking: false },
  ];

  // Applied on every attempt, so a retry after longCacheUnavailable flips will
  // actually go out without the unsupported ttl field.
  const stripSystemTtl = (blocks) =>
    !longCacheUnavailable || !Array.isArray(blocks)
      ? blocks
      : blocks.map((b) =>
          b?.cache_control ? { ...b, cache_control: { type: 'ephemeral' } } : b
        );

  let lastErr;
  for (const plan of plans) {
    const model = resolveModel(cheap);
    const msgs = plan.structured
      ? messages
      : messages.map((m, i) => {
          if (i !== messages.length - 1) return m;
          const content = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }];
          return {
            ...m,
            content: [
              ...content,
              {
                type: 'text',
                text:
                  'Respond with ONLY a single JSON object (no prose, no code fence) that validates ' +
                  'against this JSON schema:\n' +
                  JSON.stringify(schema),
              },
            ],
          };
        });

    const params = { model, max_tokens: maxTokens, system: stripSystemTtl(system), messages: msgs };
    if (plan.thinking) params.thinking = { type: 'adaptive' };
    if (plan.structured) params.output_config = { format: { type: 'json_schema', schema } };

    try {
      const message = await anthropic.messages.create(params);
      recordSpend({ label, model, usage: message?.usage, cheap: cheap && !fastModelUnavailable });
      if (message?.stop_reason === 'refusal') {
        throw new RefusalError(
          'The model declined to answer this request. Try a different chart or rephrase the question.'
        );
      }
      return extractJson(collectText(message));
    } catch (err) {
      if (err instanceof RefusalError) throw err;
      if (isAuthError(err)) throw err;
      if (err?.status === 404 && cheap && !fastModelUnavailable) {
        fastModelUnavailable = true; // fall back to the main model from now on
      }
      // If the account/API does not support the 1h cache TTL, drop it and retry
      // this same plan with the default five-minute cache rather than failing.
      if (!longCacheUnavailable && /cache_control|ttl/i.test(String(err?.message || ''))) {
        longCacheUnavailable = true;
        plans.unshift(plan); // stripSystemTtl() below applies on the retry
      }
      lastErr = err;
    }
  }
  throw lastErr || new Error('The analysis request failed.');
}
