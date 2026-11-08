// --------------------------------------------------------------- assistant api
// The tool-using chat agent (/api/assistant, /api/chat) and the self-learning
// run (/api/learn) that writes the operating manual + market briefing into
// references/. Extracted verbatim from vite.config.js.

import fs from 'node:fs';
import path from 'node:path';

import { AGENT_SYSTEM, AGENT_TOOLS, runAgentTool } from '../agent.js';
import { LEARN_SCHEMA, LEARN_SYSTEM, panelInventory } from '../learn.js';
import { fetchFearGreed } from '../marketdata.js';
import { addChatMessage, clearChat, listChat, recordSpend } from '../db.js';
import { errorText, failure, isAuthError, readJsonBody, sendJson } from './http.js';
import {
  KEY_HELP,
  MODEL,
  cacheControl,
  collectText,
  extractJson,
  getClient,
  hasUsableApiKey,
  loadDotEnv,
} from './ai.js';
import { REFERENCES_DIR, readReferenceDocs, tradingTimingContext } from './context.js';

// Kept from the original single-file config. The live agent persona is
// AGENT_SYSTEM in server/agent.js; this base text is currently unused but
// preserved so nothing is lost in the refactor.
export const ASSISTANT_SYSTEM_BASE = `You are **Nima's Trade AI Assistant**, a friendly crypto trading tutor and
research helper for one trader.

How you talk:
- Warm, direct, plain language. Short paragraphs. No walls of text.
- Define any piece of jargon the first time you use it, in a half-sentence aside.
- When something is uncertain, say so and explain what would settle it.

How you work:
- For anything current — prices, funding, news, launches, regulation, "what happened to X" — you MUST use
  the web_search tool before answering, and cite the sources you used.
- Use the trader's own reference documentation (below) whenever the question touches method, risk or setup
  quality; their system takes priority over generic advice.
- Be balanced about risk: mention the downside and the invalidation, not just the bull case.
- Everything you say is educational analysis, never financial advice, and you never promise outcomes.`;

export function assistantApi() {
  return {
    name: 'nima-assistant-api',
    configureServer(server) {
      // ---------------------------------------------- GET/DELETE the conversation
      server.middlewares.use('/api/chat', async (req, res, next) => {
        try {
          if (req.method === 'GET') return sendJson(res, 200, listChat('main'));
          if (req.method === 'DELETE') return sendJson(res, 200, clearChat('main'));
          return next();
        } catch (err) {
          return failure(res, err, 'Could not load the conversation');
        }
      });

      // ------------------------------------------- POST /api/learn (SSE)
      // Inspects the running panel, researches the current market, and writes an
      // operating manual plus a live briefing straight into references/ so the
      // analysis engine reads them from then on.
      server.middlewares.use('/api/learn', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();

        const send = (event, data) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        try {
          res.statusCode = 200;
          res.setHeader('content-type', 'text/event-stream; charset=utf-8');
          res.setHeader('cache-control', 'no-cache, no-transform');
          res.setHeader('connection', 'keep-alive');
          res.flushHeaders?.();

          if (!hasUsableApiKey()) {
            send('error', { error: KEY_HELP });
            return res.end();
          }

          send('stage', { message: 'Inspecting the panel: pages, models, data sources, database' });
          const inventory = await panelInventory();
          send('stage', {
            message: `Measured candle depth on 5 timeframes · ${Object.keys(inventory.database.tables).length} tables · ${inventory.referenceLibrary.length} existing documents`,
            data: {
              depth: inventory.data.depthMeasuredOnBtc,
              tables: inventory.database.tables,
              holdings: inventory.traderContext.holdings.length,
            },
          });

          send('stage', { message: 'Researching the current market and writing the documents' });
          const anthropic = getClient();
          const prompt = `Here is the machine-generated inventory of the running panel. Document it, and write the
market briefing described in the schema.

\`\`\`json
${JSON.stringify(inventory, null, 2)}
\`\`\`

Also consult the existing reference library filenames listed in the inventory: do not repeat what those
documents already cover (method, indicators, price action, strategy, risk, derivatives, news, scorecard,
execution, review metrics, data limits, money management). The manual should explain the *software* and how to
operate it; the briefing should be about *now*.`;

          let message;
          const params = {
            model: MODEL,
            max_tokens: 16000,
            system: [{ type: 'text', text: LEARN_SYSTEM, cache_control: cacheControl() }],
            messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
            output_config: { format: { type: 'json_schema', schema: LEARN_SCHEMA } },
            tools: [{ type: 'web_search_20260209', name: 'web_search' }],
          };

          try {
            message = await anthropic.messages.create(params);
            let guard = 0;
            const convo = [...params.messages];
            while (message?.stop_reason === 'pause_turn' && guard < 5) {
              guard += 1;
              convo.push({ role: 'assistant', content: message.content });
              send('stage', { message: 'Searching the web…' });
              message = await anthropic.messages.create({ ...params, messages: convo });
            }
          } catch (err) {
            if (isAuthError(err)) throw err;
            send('stage', { message: 'Web search unavailable — writing from the inventory alone' });
            delete params.tools;
            message = await anthropic.messages.create(params);
          }
          recordSpend({ label: 'learn-panel', model: MODEL, usage: message?.usage });

          const out = extractJson(collectText(message));
          const stamp = new Date().toISOString().slice(0, 10);
          const files = [
            {
              name: '13-panel-operating-manual.md',
              body: `# 13 — PANEL OPERATING MANUAL\n\n_Generated by the panel from its own running configuration on ${stamp}. Regenerate from the Trade AI Assistant page whenever the setup changes._\n\n${out.manual}\n`,
            },
            {
              name: `14-market-briefing-${stamp}.md`,
              body: `# 14 — MARKET BRIEFING (${stamp})\n\n_Researched snapshot. Time-sensitive: treat anything here as stale after about a week._\n\n${out.briefing}\n`,
            },
          ];

          const written = [];
          for (const file of files) {
            try {
              fs.writeFileSync(path.join(REFERENCES_DIR, file.name), file.body, 'utf8');
              written.push({ name: file.name, bytes: Buffer.byteLength(file.body) });
              send('stage', { message: `Wrote references/${file.name}` });
            } catch (err) {
              send('stage', { message: `Could not write ${file.name}: ${err.message}` });
            }
          }

          send('done', { summary: out.summary, files: written, inventory: { pages: inventory.pages.length } });
          return res.end();
        } catch (err) {
          try {
            send('error', { error: errorText(err, 'Learning run failed') });
          } catch {
            /* headers already sent */
          }
          return res.end();
        }
      });

      // ------------------------------------------------------ the agent turn
      server.middlewares.use('/api/assistant', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();
        try {
          const body = await readJsonBody(req);
          const question = String(body.message ?? '').trim();
          if (!question) return sendJson(res, 400, { error: 'message is required' });
          if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

          addChatMessage({ role: 'user', content: question });

          const docs = readReferenceDocs();
          const fng = await fetchFearGreed().catch(() => null);
          const system = [
            { type: 'text', text: AGENT_SYSTEM, cache_control: cacheControl() },
            {
              type: 'text',
              text:
                (fng ? `Current Fear & Greed index: ${fng.value} (${fng.label}).\n\n` : '') +
                tradingTimingContext() +
                (docs
                  ? `\n\nThe reference library currently contains:\n${docs
                      .split('\n')
                      .filter((l) => l.startsWith('# DOCUMENT:'))
                      .join('\n')}\nUse read_playbook to read any of it.`
                  : '\n\nNo reference documents have been uploaded yet.'),
            },
          ];

          // Full conversation from the database, so the agent has continuity.
          const stored = listChat('main', 40);
          const history = stored.map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content,
          }));

          const anthropic = getClient();
          const localTools = AGENT_TOOLS.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
          }));
          const webTool = { type: 'web_search_20260209', name: 'web_search' };

          const used = [];
          let message;
          let guard = 0;
          let toolsEnabled = [...localTools, webTool];

          // Agent loop: keep handing tool results back until it answers.
          // eslint-disable-next-line no-constant-condition
          while (true) {
            guard += 1;
            if (guard > 12) break;

            const params = { model: MODEL, max_tokens: 8000, system, messages: history, tools: toolsEnabled };
            try {
              message = await anthropic.messages.create(params);
            } catch (err) {
              if (isAuthError(err)) throw err;
              // Web search unsupported on this account: drop it and carry on with
              // the local tools, which are the important half.
              if (toolsEnabled.includes(webTool)) {
                toolsEnabled = localTools;
                continue;
              }
              throw err;
            }
            recordSpend({ label: 'assistant', model: MODEL, usage: message?.usage });

            if (message.stop_reason === 'refusal') break;

            if (message.stop_reason === 'pause_turn') {
              history.push({ role: 'assistant', content: message.content });
              continue;
            }

            if (message.stop_reason === 'tool_use') {
              history.push({ role: 'assistant', content: message.content });
              const results = [];
              for (const block of message.content.filter((b) => b.type === 'tool_use')) {
                try {
                  const out = await runAgentTool(block.name, block.input || {}, { readReferenceDocs });
                  used.push({
                    tool: block.name,
                    summary: out.summary,
                    wrote: Boolean(out.wrote),
                    // e.g. show_chart: the frontend renders this under the reply,
                    // and it is persisted with the message so it survives reloads.
                    ...(out.display ? { display: out.display } : {}),
                  });
                  results.push({
                    type: 'tool_result',
                    tool_use_id: block.id,
                    content: JSON.stringify(out.result).slice(0, 60000),
                  });
                } catch (err) {
                  used.push({ tool: block.name, summary: `failed: ${err.message}`, error: true });
                  results.push({
                    type: 'tool_result',
                    tool_use_id: block.id,
                    content: JSON.stringify({ error: String(err.message) }),
                    is_error: true,
                  });
                }
              }
              history.push({ role: 'user', content: results });
              continue;
            }

            break; // end_turn
          }

          if (message?.stop_reason === 'refusal') {
            const reply =
              "I'd rather not take that one on. Ask me about the setup, the risk or the market context instead.";
            addChatMessage({ role: 'assistant', content: reply });
            return sendJson(res, 200, { reply, tools: used });
          }

          const reply =
            collectText(message) || 'I could not put an answer together that time — try asking again.';
          addChatMessage({ role: 'assistant', content: reply, tools: used });
          return sendJson(res, 200, { reply, tools: used });
        } catch (err) {
          return failure(res, err, 'Assistant failed');
        }
      });
    },
  };
}
