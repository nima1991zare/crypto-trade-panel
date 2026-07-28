import { Component } from 'react';
import Icon from './Icons.jsx';

/** Keeps one broken component from blanking the whole panel. */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Nima crashed in a component:', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="neu-card border-destructive/30 p-6" role="alert">
        <div className="flex items-center gap-2 text-destructive">
          <Icon name="warning" className="h-5 w-5" />
          <h2 className="text-sm font-semibold">This part of the panel hit a problem</h2>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          {this.props.label ? `${this.props.label} could not render. ` : ''}
          Everything else still works. Reloading usually clears it.
        </p>
        <p className="neu-inset mt-3 p-2.5 font-mono text-xs text-muted-foreground/90">
          {String(error?.message || error)}
        </p>
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="neu-btn-primary focus-ring px-3 py-1.5 text-xs"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="neu-btn focus-ring px-3 py-1.5 text-xs font-medium"
          >
            Reload panel
          </button>
        </div>
      </div>
    );
  }
}
