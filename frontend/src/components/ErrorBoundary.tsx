import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, PANEL_CLS } from './ui.tsx';
import { IconRefresh } from './icons.tsx';

export interface ErrorBoundaryProps {
  resetKey: string;
  title: string;
  description: string;
  resetLabel: string;
  backLabel: string;
  onGoOverview: () => void;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error !== null) {
      this.setState({ error: null });
    }
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is captured into state to keep navigation shell responsive
  }

  handleReset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div
          role="alert"
          data-testid="screen-error-boundary"
          className={`p-6 space-y-4 ${PANEL_CLS}`}
        >
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-[var(--status-err)]">
              {this.props.title}
            </h1>
            <p className="text-[13px] text-[var(--fg-secondary)]">
              {this.props.description}
            </p>
            <p className="font-mono text-xs text-[var(--fg-muted)] break-all">
              {this.state.error.message}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={this.handleReset}>
              <IconRefresh width={14} height={14} />
              <span>{this.props.resetLabel}</span>
            </Button>
            <Button
              onClick={() => {
                this.setState({ error: null });
                this.props.onGoOverview();
              }}
            >
              {this.props.backLabel}
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
