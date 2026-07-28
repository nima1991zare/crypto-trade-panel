import { useEffect, useState } from 'react';
import Sidebar from './components/Sidebar.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import DominanceBar from './components/DominanceBar.jsx';
import Icon from './components/Icons.jsx';
import LandingPage from './components/LandingPage.jsx';
import CryptoPage from './components/CryptoPage.jsx';
import AnalysisPage from './components/AnalysisPage.jsx';
import InvestmentPage from './components/InvestmentPage.jsx';
import AiAssistantPage from './components/AiAssistantPage.jsx';
import JournalPage from './components/JournalPage.jsx';
import BacktestPage from './components/BacktestPage.jsx';
import MoneyPage from './components/MoneyPage.jsx';
import WalletPage from './components/WalletPage.jsx';
import AlertsPage from './components/AlertsPage.jsx';
import NewsPage from './components/NewsPage.jsx';
import ReferencePage from './components/ReferencePage.jsx';
import useAlertChecker, { useHeartbeat } from './lib/useAlertChecker.js';
import { hydrateAll, startStateSync } from './lib/syncstore.js';
import { PageActiveContext } from './lib/pageActive.js';
import { loadSettings } from './lib/settings.js';
import { todayLabel } from './lib/format.js';

const PAGES = {
  home: { section: 'Nima', title: 'Home' },
  crypto: { section: 'Technical', title: 'Crypto' },
  'analysis-by-image': { section: 'Technical', title: 'Analysis by Image' },
  wallet: { section: 'Invest', title: 'My Wallet' },
  investment: { section: 'Invest', title: 'Investment' },
  money: { section: 'Invest', title: 'Money Management' },
  assistant: { section: 'Nima', title: 'Trade AI Assistant' },
  journal: { section: 'Trading', title: 'Journal' },
  backtest: { section: 'Trading', title: 'Backtest' },
  alerts: { section: 'Trading', title: 'Price Alerts' },
  news: { section: 'Markets', title: 'News' },
  reference: { section: 'Library', title: 'Reference' },
};

export default function App() {
  const [active, setActive] = useState('home');
  const [cryptoCoin, setCryptoCoin] = useState(null);
  const { toasts, dismiss } = useAlertChecker();
  useHeartbeat();

  useEffect(() => {
    hydrateAll();
    loadSettings();
    // Keeps this window in step with the database when the background watcher or
    // another window changes something.
    return startStateSync();
  }, []);

  const openCoin = (coin) => {
    setCryptoCoin(coin);
    setActive('crypto');
  };

  // Pages are mounted on first visit and then kept alive.
  const [visited, setVisited] = useState(() => new Set(['home']));
  useEffect(() => {
    setVisited((prev) => (prev.has(active) ? prev : new Set([...prev, active])));
  }, [active]);

  const renderPage = (id) => {
    switch (id) {
      case 'home':
        return <LandingPage onOpenCoin={openCoin} onNavigate={setActive} />;
      case 'crypto':
        return <CryptoPage initialCoin={cryptoCoin} onInitialConsumed={() => setCryptoCoin(null)} />;
      case 'analysis-by-image':
        return <AnalysisPage />;
      case 'wallet':
        return <WalletPage onOpenCoin={openCoin} onNavigate={setActive} />;
      case 'investment':
        return <InvestmentPage onOpenCoin={openCoin} onNavigate={setActive} />;
      case 'money':
        return <MoneyPage onNavigate={setActive} />;
      case 'assistant':
        return <AiAssistantPage onNavigate={setActive} onOpenCoin={openCoin} />;
      case 'journal':
        return <JournalPage />;
      case 'backtest':
        return <BacktestPage />;
      case 'alerts':
        return <AlertsPage />;
      case 'news':
        return <NewsPage />;
      case 'reference':
        return <ReferencePage />;
      default:
        return null;
    }
  };

  const page = PAGES[active] || PAGES.home;

  return (
    <div className="flex min-h-screen">
      <Sidebar active={active} onNavigate={setActive} />

      <main className="flex h-screen min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 bg-background/95 px-5 py-4 shadow-[0_10px_24px_-16px_rgba(3,8,18,0.9)] backdrop-blur md:px-8">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{page.section}</p>
            <h1 className="truncate text-xl font-semibold md:text-2xl">{page.title}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {/* Market regime at a glance. AI spend moved to the Trade AI
                Assistant page, where the spending actually happens. */}
            <DominanceBar />
            <p className="neu-pill hidden stat-value text-xs text-muted-foreground sm:inline-flex">
              {todayLabel()}
            </p>
          </div>
        </header>

        <div className="flex-1 p-5 md:p-8">
          {/* Every page visited stays mounted and is merely hidden, so navigating
              away never discards a conversation, an analysis or typed input.
              Timers inside pages pause while hidden (see lib/pageActive.js). */}
          {[...visited].map((id) => (
            <div key={id} className={active === id ? 'contents' : 'hidden'} aria-hidden={active !== id}>
              <PageActiveContext.Provider value={active === id}>
                <ErrorBoundary label={PAGES[id]?.title || id}>{renderPage(id)}</ErrorBoundary>
              </PageActiveContext.Provider>
            </div>
          ))}
        </div>
      </main>

      {toasts.length ? (
        <div className="fixed bottom-4 right-4 z-50 w-72 space-y-2">
          {toasts.map((t) => (
            <div key={t.id} role="alert" className="neu-card flex items-start gap-2.5 border-primary/30 p-3">
              <Icon name="alerts" className="mt-0.5 h-4 w-4 shrink-0 text-primary-soft" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">{t.symbol} alert</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t.message}</p>
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss alert"
                className="focus-ring rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
