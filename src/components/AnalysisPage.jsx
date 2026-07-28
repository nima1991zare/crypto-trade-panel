import { useEffect, useRef, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import ImageUpload from './ImageUpload.jsx';
import SignalResults from './SignalResults.jsx';
import { AnalysisSkeleton } from './Skeleton.jsx';
import { api } from '../lib/api.js';

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const comma = s.indexOf(',');
      resolve(comma === -1 ? s : s.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error('Could not read that file'));
    reader.readAsDataURL(file);
  });
}

export default function AnalysisPage() {
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [logged, setLogged] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!loading) {
      clearInterval(timerRef.current);
      return undefined;
    }
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(timerRef.current);
  }, [loading]);

  const analyse = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setLogged(false);
    try {
      const imageBase64 = await toBase64(file);
      const out = await api.analyzeImage({ imageBase64, mediaType: file.type || 'image/png' });
      setResult(out);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const logToJournal = async () => {
    if (!result) return;
    try {
      await api.journalAdd({
        source: 'Chart image',
        asset: result.asset || 'unknown',
        timeframe: result.timeframe || 'unknown',
        warning: result.warning || null,
        buy_sell: result.buy_sell,
        long_short: result.long_short,
        outcome: 'open',
        note: '',
      });
      setLogged(true);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="neu-card p-4">
        <h2 className="text-sm font-semibold">Analysis by image</h2>
        <p className="text-xs text-muted-foreground">
          Screenshot any chart — TradingView, an exchange, a phone app. The engine reads the asset and
          timeframe off the image and scores it against your reference playbook.
        </p>
      </div>

      <ImageUpload file={file} onFile={setFile} disabled={loading} />

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={analyse}
          disabled={!file || loading}
          className="neu-btn-primary focus-ring flex items-center gap-2 px-4 py-2 text-sm"
        >
          {loading ? <Spinner /> : <Icon name="chart" className="h-4 w-4" />}
          {loading ? 'Analysing…' : 'Analyze chart'}
        </button>
        {!file ? <p className="text-xs text-muted-foreground">Add an image to enable analysis.</p> : null}
      </div>

      {error ? (
        <p role="alert" className="neu-inset border-destructive/30 p-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {loading ? (
        <AnalysisSkeleton
          elapsed={elapsed}
          stages={[
            'Reading the chart image',
            'Identifying asset, timeframe and structure',
            'Scoring confluence against your playbook',
            'Building entries, stops and targets',
          ]}
        />
      ) : null}

      {!loading && result ? (
        <div className="space-y-4">
          <SignalResults result={result} />
          <button
            type="button"
            onClick={logToJournal}
            disabled={logged}
            className="neu-btn focus-ring flex items-center gap-2 px-3 py-2 text-xs font-medium"
          >
            <Icon name={logged ? 'check' : 'journal'} className="h-4 w-4" />
            {logged ? 'Logged to Journal' : 'Log this signal to Journal'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
