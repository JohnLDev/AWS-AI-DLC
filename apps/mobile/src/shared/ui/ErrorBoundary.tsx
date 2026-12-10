import { Component, type ErrorInfo, type ReactNode } from 'react';
import { GenericErrorScreen } from './GenericErrorScreen';

interface Props {
  children: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
}

/** Tela genérica para erro inesperado. Nunca mostra o detalhe técnico ao usuário. */
export class ErrorBoundary extends Component<Props, { hasError: boolean }> {
  override state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info);
  }

  override render() {
    if (this.state.hasError) return <GenericErrorScreen onRetry={() => this.setState({ hasError: false })} />;
    return this.props.children;
  }
}
