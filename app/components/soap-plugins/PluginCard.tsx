import type { ReactNode } from "react";

import { Icon } from "~/components/ui/icons";

/**
 * Seção recolhível da coluna PLUGINS: uma linha com título, selo opcional e o "+" que vira "×" ao
 * abrir. A descrição e o conteúdo ficam dentro, empilhados, para caber na coluna estreita.
 */
export function PluginCard(props: {
  badge?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  description: ReactNode;
  title: string;
}) {
  return (
    <details className="group border-t border-term-line last:border-b" open={props.defaultOpen ?? false}>
      <summary className="flex h-12 cursor-pointer list-none items-center gap-2 px-1 text-lg font-medium [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 truncate">{props.title}</span>
        {props.badge ? <span className="shrink-0 whitespace-nowrap font-mono text-xs text-term-muted">{props.badge}</span> : null}
        <Icon className="size-5 shrink-0 text-term-muted transition group-open:rotate-45" name="plus" />
      </summary>
      <div className="space-y-4 px-1 pb-4">
        <p className="text-sm text-term-muted">{props.description}</p>
        {props.children}
      </div>
    </details>
  );
}
