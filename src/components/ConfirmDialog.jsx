import { useEffect, useRef } from 'react';

export default function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = 'Remove',
  destructive = true,
  onConfirm,
  onCancel,
}) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    ref.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/80 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="neu-card w-full max-w-sm p-5"
      >
        <h2 className="text-sm font-semibold">{title}</h2>
        {body ? <p className="mt-2 text-sm text-muted-foreground">{body}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="neu-btn focus-ring px-3 py-1.5 text-xs font-medium">
            Cancel
          </button>
          <button
            ref={ref}
            type="button"
            onClick={onConfirm}
            className={`${
              destructive ? 'neu-btn-danger' : 'neu-btn-primary'
            } focus-ring px-3 py-1.5 text-xs font-semibold`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
