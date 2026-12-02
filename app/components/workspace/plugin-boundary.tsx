import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from "react";

/**
 * Isola a falha de um plugin: se ele não renderizar, só a seção dele mostra um aviso e o formulário
 * do atendimento continua utilizável (AGENTS.md: falha local vira aviso na tela, não erro vermelho).
 *
 * Os plugins só renderizam no navegador, depois da montagem. O React não usa *error boundaries* na
 * renderização do servidor (SSR): lá um erro de plugin derrubaria a rota inteira, formulário
 * incluso. No navegador a classe abaixo captura o erro e mostra o aviso no lugar do plugin.
 */
class PluginErrorBoundary extends Component<
  { children: ReactNode; label: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Plugin "${this.props.label}" falhou ao renderizar`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="rounded border border-term-warn/40 p-4 text-sm" role="alert">
        <p className="font-medium text-term-warn">{this.props.label}</p>
        <p className="mt-1 text-term-muted">
          Este plugin não pôde ser exibido. O atendimento continua normal e o rascunho está salvo.
        </p>
        <button
          className="mt-2 rounded border border-term-line px-2 hover:border-term-accent"
          onClick={() => this.setState({ error: null })}
          type="button"
        >
          Tentar de novo
        </button>
      </div>
    );
  }
}

export function PluginBoundary(props: { children: ReactNode; label: string }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return <div aria-hidden="true" className="h-12" />;
  }

  return <PluginErrorBoundary label={props.label}>{props.children}</PluginErrorBoundary>;
}
