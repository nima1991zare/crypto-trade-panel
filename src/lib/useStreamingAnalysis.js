// Consumes the SSE analysis stream and surfaces fields as soon as they are
// complete, so a 30-60s wait shows real progress instead of a spinner.
//
// The model emits schema-constrained JSON, so the partial text is partial JSON.
// Rather than trying to parse it, we extract completed string values with a
// tolerant regex — good enough to reveal asset, timeframe, signals and the
// reasoning while the rest is still being written.

import { useCallback, useRef, useState } from 'react';

function extractField(text, key) {
  const m = text.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
  if (!m) return null;
  try {
    return JSON.parse(`"${m[1]}"`);
  } catch {
    return m[1];
  }
}

/** Pull whatever is readable out of a half-written JSON payload. */
function peek(text) {
  if (!text) return null;
  const reasons = [...text.matchAll(/"reason"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => {
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {
      return m[1];
    }
  });
  const signals = [...text.matchAll(/"signal"\s*:\s*"(\w+)"/g)].map((m) => m[1]);
  return {
    asset: extractField(text, 'asset'),
    timeframe: extractField(text, 'timeframe'),
    warning: extractField(text, 'warning'),
    signals,
    reasons,
    chars: text.length,
  };
}

export default function useStreamingAnalysis() {
  const [stages, setStages] = useState([]);
  const [partial, setPartial] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const abortRef = useRef(null);

  const reset = useCallback(() => {
    setStages([]);
    setPartial(null);
    setError(null);
  }, []);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setLoading(false);
  }, []);

  const run = useCallback(
    async (body) => {
      reset();
      setResult(null);
      setLoading(true);
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch('/api/analyze-coin-stream', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(`Stream failed (${res.status})`);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        // eslint-disable-next-line no-constant-condition
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let split;
          // SSE frames are separated by a blank line
          while ((split = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, split);
            buffer = buffer.slice(split + 2);
            const eventMatch = frame.match(/^event: (.+)$/m);
            const dataMatch = frame.match(/^data: (.+)$/m);
            if (!eventMatch || !dataMatch) continue;
            const event = eventMatch[1].trim();
            let data;
            try {
              data = JSON.parse(dataMatch[1]);
            } catch {
              continue;
            }

            if (event === 'stage') {
              setStages((s) => [...s, data]);
            } else if (event === 'partial') {
              setPartial(peek(data.text));
            } else if (event === 'done') {
              setResult(data);
              setLoading(false);
              return data;
            } else if (event === 'error') {
              throw new Error(data.error || 'Analysis failed');
            }
          }
        }
        throw new Error('The stream ended before a result arrived.');
      } catch (err) {
        if (err.name === 'AbortError') return null;
        setError(err.message);
        setLoading(false);
        return null;
      }
    },
    [reset]
  );

  return { run, cancel, stages, partial, result, error, loading, setResult };
}
