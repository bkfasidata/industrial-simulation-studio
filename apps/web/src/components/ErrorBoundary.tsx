import { Component, type ReactNode } from 'react';
import { logger } from '@iss/core';
export class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; name?: string }, { err: Error | null }> {
  override state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  override componentDidCatch(err: Error) { logger.error(this.props.name ?? 'ui', `Lỗi hiển thị: ${err.message}`); }
  override render() { return this.state.err ? (this.props.fallback ?? <div className="p-2 text-red-400">Lỗi: {this.state.err.message}</div>) : this.props.children; }
}
