import { Component, type ReactNode } from "react";

/** Last line of defence: a render error shows a recoverable screen instead of an empty window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("DaddyMail crashed:", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid h-full place-items-center bg-app p-6 text-center">
        <div className="max-w-sm space-y-3">
          <div className="text-[17px] font-semibold">Something went wrong</div>
          <div className="selectable break-words text-[12px] text-muted">{this.state.error.message}</div>
          <div className="flex justify-center gap-2">
            <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button>
            <button className="btn btn-primary" onClick={() => location.reload()}>Reload</button>
          </div>
        </div>
      </div>
    );
  }
}
