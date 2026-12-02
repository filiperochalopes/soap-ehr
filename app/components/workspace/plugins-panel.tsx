import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "~/components/ui/icons";
import { cn } from "~/lib/utils";

export type PluginsTab = "history" | "plugins";

/**
 * Coluna PLUGINS do prontuário: abas Histórico e Plugins. Os plugins entram por `plugins` (hoje
 * os cartões do registro atual); o contrato de plugin em repositórios próprios é da v0.5.
 * Em telas estreitas a coluna vira um painel por cima do formulário, aberto por um botão.
 */
export function PluginsPanel(props: {
  history: ReactNode;
  onClose: () => void;
  onTabChange: (tab: PluginsTab) => void;
  open: boolean;
  plugins: ReactNode;
  tab: PluginsTab;
}) {
  const { t } = useTranslation();
  const tabs: Array<{ key: PluginsTab; label: string }> = [
    { key: "history", label: t("pluginsPanel.history") },
    { key: "plugins", label: t("pluginsPanel.plugins") },
  ];

  return (
    <aside
      aria-label={t("pluginsPanel.title")}
      className={cn(
        "min-h-0 overflow-y-auto px-6 py-4",
        "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-12 max-lg:top-14 max-lg:z-30 max-lg:bg-term-bg",
        !props.open && "max-lg:hidden",
      )}
      data-slot="plugin-panels"
    >
      <div className="flex h-12 items-center">
        <h2 className="font-mono text-base uppercase tracking-widest">{t("pluginsPanel.title")}</h2>
        <button
          aria-label={t("pluginsPanel.close")}
          className="ml-auto grid size-8 place-items-center rounded text-term-muted hover:bg-term-raised hover:text-term-ink lg:hidden"
          onClick={props.onClose}
          type="button"
        >
          <Icon className="size-5" name="x" />
        </button>
      </div>
      <div className="flex border-b border-term-line" role="tablist">
        {tabs.map((item, index) => (
          <button
            aria-selected={props.tab === item.key}
            className={cn(
              "-mb-px h-12 border-b-2 px-4 text-lg",
              index > 0 && "ml-2",
              props.tab === item.key
                ? "border-term-accent font-medium"
                : "border-transparent text-term-muted hover:text-term-ink",
            )}
            key={item.key}
            onClick={() => props.onTabChange(item.key)}
            role="tab"
            type="button"
          >
            {item.label}
          </button>
        ))}
      </div>
      <div hidden={props.tab !== "history"} role="tabpanel">
        {props.history}
      </div>
      <div className="space-y-4 pt-4" hidden={props.tab !== "plugins"} role="tabpanel">
        {props.plugins}
      </div>
    </aside>
  );
}
