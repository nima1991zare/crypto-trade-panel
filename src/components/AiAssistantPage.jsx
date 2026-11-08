// The trader agent. Two thirds conversation, one third "learn this panel".
//
// The conversation lives in the database, so switching pages or reloading never
// loses it, and the agent keeps its context. Every tool it used is shown under
// the reply — including anything it changed.

import { useEffect, useRef, useState } from 'react';
import Icon, { NimaMark, Spinner } from './Icons.jsx';
import NimaChart from './NimaChart.jsx';
import { getJson, postJson } from '../lib/api.js';
import { usePageActive } from '../lib/pageActive.js';
import SpendCounter from './SpendCounter.jsx';

const SUGGESTIONS = [
  'Look at my wallet and tell me what I should do next',
  'Is there a valid setup on anything in my watch list right now?',
  'Why is BTC good to invest in right now? Show me the chart',
  'What does my journal say about which setup actually works for me?',
  'How much USDT should I risk on BTC at the moment, and why?',
  'Set an alert where BTC would invalidate the current structure',
];

const TOOL_LABELS = {
  get_wallet: 'read your wallet',
  get_market: 'read live indicators',
  get_watchlist_prices: 'read tracked prices',
  get_top_market: 'read the top market',
  get_news: 'read rated news',
  get_journal: 'read your journal',
  get_backtest: 'ran a backtest',
  read_playbook: 'read your playbook',
  get_invest_analysis: 'read the investment analysis',
  get_signal_analysis: 'read the signal analysis',
  show_chart: 'showed the chart',
  create_alert: 'created an alert',
  add_to_watchlist: 'added to your watch list',
  add_journal_note: 'wrote a journal note',
};

/** Chart displays attached to a message by the show_chart tool. */
function chartsOf(m) {
  return (m.tools || []).filter((t) => t?.display?.type === 'chart' && t.display.coinId);
}

export default function AiAssistantPage({ onNavigate }) {
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="xl:col-span-2">
        <AgentChat />
      </div>
      <div className="xl:col-span-1">
        <LearnBox onNavigate={onNavigate} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- the chat
function AgentChat() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const endRef = useRef(null);
  const active = usePageActive();

  // Load the stored conversation once.
  useEffect(() => {
    let alive = true;
    getJson('/api/chat')
      .then((list) => {
        if (!alive) return;
        setMessages(Array.isArray(list) ? list : []);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (active) endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, active]);

  const send = async (text) => {
    const content = String(text ?? input).trim();
    if (!content || loading) return;
    setMessages((m) => [...m, { role: 'user', content, id: `local-${Date.now()}` }]);
    setInput('');
    setLoading(true);
    setError(null);
    try {
      const out = await postJson('/api/assistant', { message: content });
      setMessages((m) => [...m, { role: 'assistant', content: out.reply, tools: out.tools, id: `a-${Date.now()}` }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const clear = async () => {
    if (loading) return;
    setMessages([]);
    try {
      await fetch('/api/chat', { method: 'DELETE' });
    } catch {
      /* ignore */
    }
  };

  // Indices of the two most recent messages that carry a chart — only those get
  // a live chart; older ones collapse to a note.
  const liveChartIdx = new Set(
    messages
      .map((m, i) => (chartsOf(m).length ? i : -1))
      .filter((i) => i >= 0)
      .slice(-2)
  );

  return (
    <div className="neu-card flex h-[calc(100vh-11rem)] flex-col">
      <div className="flex flex-wrap items-start justify-between gap-2 p-4">
        <div>
          <h2 className="text-sm font-semibold">Trade AI Assistant</h2>
          <p className="text-[11px] text-muted-foreground">
            An agent with direct access to your wallet, indicators, journal, backtest and playbook. It can set
            alerts and note the journal, and it says so when it does.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* Moved off the global header: this is where the spending happens. */}
          <SpendCounter />
          {messages.length ? (
            <button type="button" onClick={clear} className="neu-btn focus-ring px-2.5 py-1 text-[11px]">
              New chat
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-2">
        {!loaded ? (
          <div className="flex h-full items-center justify-center">
            <Spinner className="h-4 w-4 text-muted-foreground" />
          </div>
        ) : null}

        {loaded && !messages.length ? (
          <div className="mx-auto max-w-xl py-6 text-center">
            <NimaMark className="mx-auto h-14 w-14" />
            <p className="mt-3 text-sm font-medium">Ask me about your positions, or the market</p>
            <p className="mt-1 text-xs text-muted-foreground">
              I look at your actual data before answering, and I keep this conversation between visits.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="neu-btn focus-ring rounded-full px-3 py-1.5 text-xs"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {messages.map((m, i) => {
          const charts = chartsOf(m);
          // Only the most recent chart-bearing replies keep a LIVE chart mounted,
          // so a long conversation does not stack up dozens of candle pollers.
          const live = liveChartIdx.has(i);
          return (
            <div key={m.id || i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={charts.length ? 'w-full max-w-full' : 'max-w-[88%]'}>
                <div
                  className={`whitespace-pre-wrap px-3.5 py-2.5 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'rounded-2xl bg-primary text-on-primary shadow-neu-primary'
                      : 'neu-inset text-foreground'
                  }`}
                >
                  {m.content}
                </div>

                {charts.map((t, n) =>
                  live ? (
                    <div key={`chart-${n}`} className="mt-2">
                      <NimaChart
                        coin={{
                          id: t.display.coinId,
                          name: t.display.name || t.display.symbol,
                          symbol: t.display.symbol,
                          image: t.display.image || null,
                        }}
                        initialTimeframe={t.display.timeframe || '4h'}
                      />
                    </div>
                  ) : (
                    <p key={`chart-${n}`} className="neu-inset mt-2 p-2.5 text-[11px] text-muted-foreground">
                      <Icon name="chart" className="mr-1 inline h-3 w-3" />
                      {t.display.symbol} {t.display.timeframe || '4h'} chart was shown here — ask about it again
                      to bring it back.
                    </p>
                  )
                )}

                {m.tools?.length ? (
                  <ul className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.tools.map((t, n) => (
                      <li
                        key={`${t.tool}-${n}`}
                        className={`neu-pill text-[10px] ${
                          t.error ? 'text-destructive' : t.wrote ? 'text-accent' : 'text-muted-foreground'
                        }`}
                        title={t.summary}
                      >
                        <Icon
                          name={t.error ? 'warning' : t.wrote ? 'check' : 'info'}
                          className="mr-1 inline h-2.5 w-2.5"
                        />
                        {TOOL_LABELS[t.tool] || t.tool}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          );
        })}

        {loading ? (
          <div className="flex justify-start">
            <div className="neu-inset flex items-center gap-2 px-3.5 py-2.5 text-sm text-muted-foreground">
              <Spinner className="h-4 w-4" />
              Reading your data and thinking…
            </div>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="neu-inset border-destructive/30 p-3 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <div ref={endRef} />
      </div>

      <div className="p-3">
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={2}
            placeholder="Ask about your wallet, a coin, your journal…  (Enter to send, Shift+Enter for a new line)"
            className="neu-input focus-ring flex-1 resize-none text-sm"
          />
          <button
            type="button"
            onClick={() => send()}
            disabled={loading || !input.trim()}
            aria-label="Send message"
            className="neu-btn-primary focus-ring flex h-10 w-10 items-center justify-center"
          >
            {loading ? <Spinner /> : <Icon name="send" className="h-4 w-4" />}
          </button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Decision support, not order execution. You place every trade yourself.
        </p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------- the learn box
function LearnBox({ onNavigate }) {
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [docs, setDocs] = useState([]);

  const loadDocs = () =>
    getJson('/api/references')
      .then((list) => setDocs(Array.isArray(list) ? list : []))
      .catch(() => {});

  useEffect(() => {
    loadDocs();
  }, []);

  useEffect(() => {
    if (!running) return undefined;
    setElapsed(0);
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const run = async () => {
    setRunning(true);
    setStages([]);
    setResult(null);
    setError(null);
    try {
      const res = await fetch('/api/learn', { method: 'POST' });
      if (!res.ok || !res.body) throw new Error(`Learning run failed (${res.status})`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let split;
        while ((split = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const ev = frame.match(/^event: (.+)$/m)?.[1]?.trim();
          const raw = frame.match(/^data: (.+)$/m)?.[1];
          if (!ev || !raw) continue;
          let data;
          try {
            data = JSON.parse(raw);
          } catch {
            continue;
          }
          if (ev === 'stage') setStages((s) => [...s, data]);
          else if (ev === 'done') {
            setResult(data);
            await loadDocs();
          } else if (ev === 'error') throw new Error(data.error);
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  };

  const generated = docs.filter((d) => /^1[34]-/.test(d.name));

  return (
    <section className="neu-card p-4">
      <div className="flex items-start gap-2">
        <span className="neu-panel flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
          <Icon name="reference" className="h-4 w-4 text-accent" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Learn this panel</h2>
          <p className="text-[11px] text-muted-foreground">
            One click and the agent inspects the running system — every page, model, data source, measured
            candle depth, database table and your own settings — researches the current market, then writes an
            operating manual and a briefing into your reference library.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={run}
        disabled={running}
        className="neu-btn-primary focus-ring mt-3 flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm"
      >
        {running ? <Spinner className="h-4 w-4" /> : <Icon name="backtest" className="h-4 w-4" />}
        {running ? `Learning… ${elapsed}s` : 'Study the panel & write it down'}
      </button>

      <p className="mt-2 text-[10px] text-muted-foreground">
        Writes <span className="font-mono">13-panel-operating-manual.md</span> and a dated market briefing. The
        analysis engine reads both from then on, so every later signal knows how the panel works.
      </p>

      {stages.length ? (
        <ul className="mt-3 space-y-1.5">
          {stages.map((s, i) => (
            <li key={i} className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <Icon
                name={i === stages.length - 1 && running ? 'info' : 'check'}
                className={`mt-0.5 h-3 w-3 shrink-0 ${i === stages.length - 1 && running ? 'text-primary-soft' : 'text-gain'}`}
              />
              <span>{s.message}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {stages.find((s) => s.data?.depth) ? (
        <div className="neu-inset mt-3 p-2.5">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Measured candle depth</p>
          <ul className="mt-1 space-y-0.5">
            {Object.entries(stages.find((s) => s.data?.depth).data.depth).map(([tf, d]) => (
              <li key={tf} className="text-[10px] text-muted-foreground">
                <span className="stat-value text-foreground">{tf}</span> · {d.bars ?? '—'} bars
                {d.from ? ` from ${d.from}` : ''}
                {d.unavailable?.length ? ` · ${d.unavailable.join(', ')} n/a` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="neu-inset mt-3 border-destructive/30 p-2.5 text-[11px] text-destructive">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="neu-inset mt-3 border-gain/30 p-2.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-gain">
            <Icon name="check" className="h-3 w-3" />
            Written to your reference library
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">{result.summary}</p>
          <ul className="mt-1.5 space-y-0.5">
            {(result.files || []).map((f) => (
              <li key={f.name} className="font-mono text-[10px] text-accent">
                {f.name} · {(f.bytes / 1024).toFixed(1)} KB
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => onNavigate?.('reference')}
            className="neu-btn focus-ring mt-2 w-full px-2 py-1 text-[11px]"
          >
            Open the Reference page
          </button>
        </div>
      ) : null}

      {generated.length && !result ? (
        <div className="mt-3">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Already generated</p>
          <ul className="mt-1 space-y-0.5">
            {generated.map((d) => (
              <li key={d.name} className="font-mono text-[10px] text-muted-foreground">
                {d.name}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-4 border-t border-border pt-3">
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">What the agent can reach</p>
        <ul className="mt-1.5 space-y-1 text-[11px] text-muted-foreground">
          <li>· Your wallet, USDT budget, tier rules and sleeve capacity</li>
          <li>· Live indicators and candles on any coin and timeframe</li>
          <li>· Rated news, the top market and Fear &amp; Greed</li>
          <li>· Your journal outcomes and the backtest expectancy</li>
          <li>· Your playbook documents, searched by section</li>
          <li className="text-accent">· It can set an alert, add to the watch list, note the journal</li>
        </ul>
      </div>
    </section>
  );
}
