import { useEffect, useState } from 'react';
import Icon, { NimaMark } from './Icons.jsx';
import TimingBox from './TimingBox.jsx';

const COLLAPSE_KEY = 'nima-sidebar-collapsed';

export default function Sidebar({ active, onNavigate }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === 'true');
  const [technicalOpen, setTechnicalOpen] = useState(
    () => active === 'crypto' || active === 'analysis-by-image'
  );

  useEffect(() => {
    localStorage.setItem(COLLAPSE_KEY, String(collapsed));
  }, [collapsed]);

  useEffect(() => {
    if (active === 'crypto' || active === 'analysis-by-image') setTechnicalOpen(true);
  }, [active]);

  // Narrow windows get the icon rail automatically so tables stop overflowing.
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 900) setCollapsed(true);
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const item = (id, icon, label, { indent = false } = {}) => {
    const isActive = active === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => onNavigate(id)}
        aria-current={isActive ? 'page' : undefined}
        title={collapsed ? label : undefined}
        className={`focus-ring flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm transition-all duration-150 ${
          isActive
            ? 'bg-background/80 text-primary shadow-neu-inset-sm border border-primary/30'
            : 'text-muted-foreground hover:text-foreground hover:shadow-neu-xs border border-transparent'
        } ${indent && !collapsed ? 'ml-3 w-[calc(100%-0.75rem)]' : ''} ${collapsed ? 'justify-center px-0' : ''}`}
      >
        <Icon name={icon} className="h-[18px] w-[18px] shrink-0" />
        {collapsed ? null : <span className="truncate">{label}</span>}
      </button>
    );
  };

  return (
    <aside
      className={`sticky top-0 flex h-screen shrink-0 flex-col border-r border-white/[0.04] bg-surface-low shadow-[8px_0_24px_rgba(0,0,0,0.6)] transition-all duration-200 ${
        collapsed ? 'w-16' : 'w-60'
      }`}
    >
      <div className="flex items-center gap-2 px-3 py-4">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="focus-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 text-left"
        >
          <NimaMark className="h-9 w-9 shrink-0" />
          {collapsed ? null : (
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">Nima</span>
              <span className="block truncate text-[11px] text-muted-foreground">Crypto terminal</span>
            </span>
          )}
        </button>
        {collapsed ? null : (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Collapse sidebar"
            className="neu-btn focus-ring p-1.5"
          >
            <Icon name="chevronLeft" className="h-4 w-4" />
          </button>
        )}
      </div>

      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Expand sidebar"
          className="neu-btn focus-ring mx-auto mb-2 p-1.5"
        >
          <Icon name="chevronRight" className="h-4 w-4" />
        </button>
      ) : null}

      <nav className="flex-1 space-y-1 overflow-y-auto px-2 pb-4">
        {item('home', 'home', 'Home')}

        <div>
          <button
            type="button"
            onClick={() => (collapsed ? setCollapsed(false) : setTechnicalOpen((v) => !v))}
            aria-expanded={technicalOpen}
            title={collapsed ? 'Technical' : undefined}
            className={`focus-ring flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted-foreground transition hover:text-foreground ${
              collapsed ? 'justify-center px-0' : ''
            }`}
          >
            <Icon name="technical" className="h-[18px] w-[18px] shrink-0" />
            {collapsed ? null : (
              <>
                <span className="flex-1 text-left">Technical</span>
                <Icon
                  name="chevronDown"
                  className={`h-4 w-4 transition-transform ${technicalOpen ? '' : '-rotate-90'}`}
                />
              </>
            )}
          </button>
          {technicalOpen || collapsed ? (
            <div className="mt-1 space-y-1">
              {item('crypto', 'crypto', 'Crypto', { indent: true })}
              {item('analysis-by-image', 'image', 'Analysis by Image', { indent: true })}
            </div>
          ) : null}
        </div>

        {item('wallet', 'wallet', 'My Wallet')}
        {item('investment', 'investment', 'Investment')}
        {item('money', 'dollar', 'Money Management')}
        {item('assistant', 'assistant', 'Trade AI Assistant')}
        {item('journal', 'journal', 'Journal')}
        {item('backtest', 'backtest', 'Backtest')}
        {item('alerts', 'alerts', 'Alerts')}
        {item('news', 'news', 'News')}
        {item('reference', 'reference', 'Reference')}
      </nav>

      <div className="p-2">
        <TimingBox collapsed={collapsed} />
      </div>
    </aside>
  );
}
