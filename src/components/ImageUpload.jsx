import { useEffect, useRef, useState } from 'react';
import Icon from './Icons.jsx';
import { fileSize } from '../lib/format.js';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

export default function ImageUpload({ file, onFile, disabled = false }) {
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState(null);
  const [notice, setNotice] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const accept = (candidate) => {
    if (!candidate) return;
    if (!candidate.type.startsWith('image/')) {
      setNotice('That file is not an image. PNG, JPEG, WebP or GIF please.');
      return;
    }
    if (candidate.size > 20 * 1024 * 1024) {
      setNotice('That image is over 20 MB — crop or compress it first.');
      return;
    }
    setNotice(null);
    onFile(candidate);
  };

  // Ctrl+V anywhere on the page
  useEffect(() => {
    const onPaste = (e) => {
      if (disabled) return;
      const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
      if (item) accept(item.getAsFile());
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const pasteFromClipboard = async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) {
          const blob = await item.getType(type);
          accept(new File([blob], `pasted.${type.split('/')[1] || 'png'}`, { type }));
          return;
        }
      }
      setNotice('No image found on the clipboard.');
    } catch {
      setNotice('The browser blocked clipboard access — press Ctrl+V instead.');
    }
  };

  if (file && preview) {
    return (
      <div className="neu-card p-3">
        <img src={preview} alt="Chart to analyse" className="neu-inset max-h-[420px] w-full object-contain p-1" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 truncate text-xs text-muted-foreground">
            {file.name} · {fileSize(file.size)}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => inputRef.current?.click()}
              className="neu-btn focus-ring px-2.5 py-1.5 text-xs font-medium"
            >
              Replace
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onFile(null)}
              className="neu-btn-danger focus-ring px-2.5 py-1.5 text-xs font-medium"
            >
              Remove
            </button>
          </div>
        </div>
        <input ref={inputRef} type="file" accept={ACCEPT} hidden onChange={(e) => accept(e.target.files?.[0])} />
      </div>
    );
  }

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload a chart screenshot"
        onClick={() => !disabled && inputRef.current?.click()}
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
          accept(e.dataTransfer.files?.[0]);
        }}
        className={`neu-well focus-ring flex cursor-pointer flex-col items-center justify-center p-10 text-center transition ${
          dragging ? 'border-primary/50 bg-primary/5' : ''
        }`}
      >
        <span className="neu-panel flex h-14 w-14 items-center justify-center rounded-2xl">
          <Icon name="upload" className="h-6 w-6 text-primary-soft" />
        </span>
        <p className="mt-3 text-sm font-medium">Drop a chart screenshot here</p>
        <p className="mt-1 text-xs text-muted-foreground">
          or click to browse · press <span className="font-mono">Ctrl+V</span> to paste
        </p>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            pasteFromClipboard();
          }}
          className="neu-btn focus-ring mt-4 px-3 py-1.5 text-xs font-medium"
        >
          Paste from clipboard
        </button>
        <input ref={inputRef} type="file" accept={ACCEPT} hidden onChange={(e) => accept(e.target.files?.[0])} />
      </div>
      {notice ? (
        <p role="alert" className="mt-2 text-xs text-secondary">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
