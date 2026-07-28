import { useEffect, useRef, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { SkeletonRows } from './Skeleton.jsx';
import { api, getJson, postJson } from '../lib/api.js';
import { fileSize, timeAgo } from '../lib/format.js';

const TEXTUAL = /\.(md|txt|csv|json)$/i;

const TABLE_LABELS = {
  holdings: 'Holdings',
  watchlist: 'Watch list',
  alerts: 'Alerts',
  journal: 'Journal entries',
  drawings: 'Chart drawings',
  news_ratings: 'Rated headlines',
  ai_cache: 'Cached analyses',
  settings: 'Saved settings',
  spend: 'Spend rows',
};

/** Everything you enter is stored here — shown so you can see it and back it up. */
function DatabaseCard() {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const load = () => getJson('/api/db').then(setInfo).catch(() => setInfo(null));

  useEffect(() => {
    load();
  }, []);

  const backup = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const out = await postJson('/api/db/backup', {});
      setMessage(`Backup written to ${out.backup.split(/[\\/]/).slice(-2).join('/')}`);
      await load();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!info) return null;
  const total = Object.values(info.tables || {}).reduce((a, b) => a + b, 0);

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Your database</h3>
          <p className="text-[11px] text-muted-foreground">
            Every holding, alert, journal entry, chart drawing and setting you enter is stored here — not in
            the browser. Clearing browser data cannot lose it.
          </p>
          <p className="mt-1 font-mono text-[11px] text-accent">{info.path}</p>
          <p className="text-[11px] text-muted-foreground">
            {info.engine} · {(info.sizeBytes / 1024).toFixed(0)} KB · {total} records
            {info.importedFromJson ? ' · migrated from the old JSON files' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={backup}
          disabled={busy}
          className="neu-btn focus-ring flex items-center gap-1.5 px-3 py-1.5 text-xs"
        >
          {busy ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="upload" className="h-3.5 w-3.5" />}
          Back up now
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {Object.entries(info.tables || {}).map(([table, n]) => (
          <div key={table} className="neu-inset p-2.5">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {TABLE_LABELS[table] || table}
            </p>
            <p className="stat-value text-base">{n}</p>
          </div>
        ))}
      </div>

      {message ? <p className="mt-2 text-[11px] text-accent">{message}</p> : null}
    </section>
  );
}

export default function ReferencePage() {
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [pending, setPending] = useState(null);
  const inputRef = useRef(null);

  const load = async () => {
    try {
      const list = await api.references();
      setFiles(Array.isArray(list) ? list : []);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const upload = async (fileList) => {
    const items = [...(fileList || [])];
    if (!items.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of items) {
        await api.referenceUpload(f.name, f);
      }
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const openPreview = async (name) => {
    if (!TEXTUAL.test(name)) {
      setPreview({ name, text: null });
      return;
    }
    setPreview({ name, text: null, loading: true });
    try {
      const text = await api.referenceText(name);
      setPreview({ name, text });
    } catch (err) {
      setPreview({ name, text: null, error: err.message });
    }
  };

  return (
    <div className="space-y-5">
      <div className="neu-card p-4">
        <h2 className="text-sm font-semibold">Reference library</h2>
        <p className="text-xs text-muted-foreground">
          These documents <span className="text-accent">are</span> the analysis engine's rulebook. Every signal
          is scored against them, and when they disagree with generic market wisdom, your documents win.
          Uploading a file with the same name replaces it; nothing is removed automatically.
        </p>
      </div>

      <div
        role="button"
        tabIndex={0}
        aria-label="Upload reference documents"
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          upload(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border p-8 text-center transition focus-ring ${
          dragging ? 'border-accent bg-accent/5' : 'border-border bg-surface hover:border-accent/50'
        }`}
      >
        {busy ? (
          <Spinner className="h-6 w-6 text-accent" />
        ) : (
          <Icon name="upload" className="h-7 w-7 text-muted-foreground" />
        )}
        <p className="mt-2 text-sm font-medium">{busy ? 'Uploading…' : 'Drop documents here'}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          or click to browse · .md, .txt, .csv, .json are read by the engine (.pdf and others are stored)
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            upload(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {error ? (
        <p role="alert" className="neu-inset border-destructive/30 p-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <DatabaseCard />

      <section className="neu-card">
        <div className="flex items-center justify-between p-4">
          <div>
            <h3 className="text-sm font-semibold">Documents</h3>
            <p className="text-[11px] text-muted-foreground">{files.length} file(s) in references/</p>
          </div>
          <button
            type="button"
            onClick={load}
            className="flex items-center gap-1.5 neu-btn px-2.5 py-1.5 text-xs focus-ring"
          >
            <Icon name="refresh" className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        <div className="border-t border-border p-4">
          {loading ? <SkeletonRows rows={3} className="h-10" /> : null}

          {!loading && !files.length ? (
            <div className="neu-well p-6 text-center">
              <p className="text-xs text-muted-foreground">No documents yet.</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Analysis will refuse to run until at least one readable document is here.
              </p>
            </div>
          ) : null}

          <ul className="space-y-2">
            {files.map((f) => (
              <li
                key={f.name}
                className="flex flex-wrap items-center gap-3 neu-inset p-3"
              >
                <Icon name="reference" className="h-4 w-4 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{f.name}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {fileSize(f.size)} · updated {timeAgo(f.modified)}
                  </p>
                </div>
                {TEXTUAL.test(f.name) ? (
                  <button
                    type="button"
                    onClick={() => openPreview(f.name)}
                    className="neu-btn px-2.5 py-1 text-[11px] focus-ring"
                  >
                    Preview
                  </button>
                ) : (
                  <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                    stored, not parsed
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setPending(f)}
                  aria-label={`Delete ${f.name}`}
                  className="icon-btn-danger focus-ring"
                >
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {preview ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-scrim/80 backdrop-blur-sm p-4"
          onClick={() => setPreview(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Preview of ${preview.name}`}
            onClick={(e) => e.stopPropagation()}
            className="my-6 w-full max-w-3xl neu-card p-5"
          >
            <div className="flex items-center justify-between">
              <p className="truncate text-sm font-semibold">{preview.name}</p>
              <button
                type="button"
                onClick={() => setPreview(null)}
                aria-label="Close preview"
                className="neu-btn p-1.5 focus-ring"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 max-h-[65vh] overflow-y-auto neu-inset p-3">
              {preview.loading ? (
                <Spinner className="h-5 w-5 text-muted-foreground" />
              ) : preview.error ? (
                <p className="text-xs text-destructive">{preview.error}</p>
              ) : preview.text === null ? (
                <p className="text-xs text-muted-foreground">This file type cannot be previewed inline.</p>
              ) : (
                <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-muted-foreground">
                  {preview.text}
                </pre>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(pending)}
        title="Delete this document?"
        body={
          pending
            ? `${pending.name} will be deleted from references/. The analysis engine will stop using its rules.`
            : ''
        }
        confirmLabel="Delete"
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          const name = pending.name;
          setPending(null);
          try {
            await api.referenceDelete(name);
            await load();
          } catch (err) {
            setError(err.message);
          }
        }}
      />
    </div>
  );
}
