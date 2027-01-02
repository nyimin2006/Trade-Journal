import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from 'react';
import {
  isTopmostDialog,
  useBackdropClose,
  useDialogFocus,
} from '../hooks/useDialogFocus';

let nextErrorBoundaryId = 0;

function ErrorBoundaryModalDialog({
  children,
  titleId,
  onDismiss,
}: {
  children: ReactNode;
  titleId: string;
  onDismiss?: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropHandlers = useBackdropClose(onDismiss);
  useDialogFocus(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopmostDialog(dialogRef.current)) return;
      onDismiss?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onDismiss]);

  return (
    <div
      {...backdropHandlers}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain outline-none"
      >
        {children}
      </div>
    </div>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
  modal?: boolean;
  onDismiss?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  private hasResetForError = false;
  private readonly titleId = `error-boundary-title-${++nextErrorBoundaryId}`;

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering or network chunk error.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error UI is displayed directly to the user with retry / reload controls.
    this.hasResetForError = false;
  }

  componentDidUpdate(
    _prevProps: ErrorBoundaryProps,
    prevState: ErrorBoundaryState,
  ): void {
    if (prevState.hasError && !this.state.hasError) {
      this.hasResetForError = false;
    }
  }

  componentWillUnmount(): void {
    if (this.state.hasError && !this.hasResetForError) {
      this.hasResetForError = true;
      this.props.onReset?.();
    }
  }

  handleRetry = (): void => {
    this.hasResetForError = true;
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  handleDismiss = (): void => {
    this.hasResetForError = true;
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
    this.props.onDismiss?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const card = (
      <div className="w-full max-w-md rounded-2xl border border-[#222228] bg-[#101013] p-6 text-center shadow-2xl">
        <h2 id={this.titleId} className="text-base font-bold text-white">
          {this.props.fallbackTitle ?? 'View unavailable offline'}
        </h2>
        <p className="mt-2 break-words text-xs text-slate-400">
          {this.state.message}
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={this.handleRetry}
            className="rounded-lg bg-[#1197e2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0e86cb]"
          >
            Try Again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg border border-[#222228] bg-[#18181b] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-[#222228]"
          >
            Reload App
          </button>
          {this.props.onDismiss && (
            <button
              type="button"
              onClick={this.handleDismiss}
              className="rounded-lg border border-[#222228] bg-[#18181b] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-[#222228]"
            >
              Close
            </button>
          )}
        </div>
      </div>
    );

    if (this.props.modal) {
      return (
        <ErrorBoundaryModalDialog
          titleId={this.titleId}
          onDismiss={this.props.onDismiss ? this.handleDismiss : undefined}
        >
          {card}
        </ErrorBoundaryModalDialog>
      );
    }

    return (
      <div
        role="alert"
        className="flex min-h-[240px] items-center justify-center p-6"
      >
        {card}
      </div>
    );
  }
}
