import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { PluginCard } from "~/components/soap-plugins/PluginCard";
import type { ClinicalSummary } from "~/lib/clinical-summary.server";

function SummarySection(props: { children: ReactNode; title: string }) {
  return (
    <section className="rounded border border-term-line p-4">
      <h4 className="field-label">{props.title}</h4>
      <div className="mt-2 text-sm leading-6">{props.children}</div>
    </section>
  );
}

export function ClinicalSummaryCard(props: {
  canGenerate?: boolean;
  error?: boolean;
  isLoading?: boolean;
  onGenerate?: () => void;
  soapNoteCount: number;
  summary: ClinicalSummary | null;
}) {
  const { t } = useTranslation();
  const showGenerateButton = Boolean(props.canGenerate && props.onGenerate);

  return (
    <PluginCard
      badge={t("clinicalSummary.badge", { count: props.soapNoteCount })}
      description={t("clinicalSummary.description")}
      title={t("clinicalSummary.title")}
    >
      {!props.soapNoteCount ? (
        <p className="text-sm text-term-muted">
          {t("clinicalSummary.empty")}
        </p>
      ) : props.isLoading ? (
        <div className="rounded border border-term-line p-4">
          <div className="summary-shimmer h-4 w-48 max-w-full rounded" />
          <p className="mt-4 text-sm font-medium">
            {t("clinicalSummary.loading")}
          </p>
          <div className="mt-4 space-y-2">
            <div className="summary-shimmer h-16 rounded" />
            <div className="summary-shimmer h-16 rounded" />
            <div className="summary-shimmer h-8 rounded" />
          </div>
        </div>
      ) : props.error ? (
        <p className="text-sm text-term-warn" role="alert">
          Falha ao gerar o resumo. Tente novamente.
        </p>
      ) : props.summary ? (
        <div className="space-y-4">
          <SummarySection title="Problemas e condições">
            <div className="space-y-2">
              {props.summary.conditions.length ? (
                props.summary.conditions.map((condition, index) => (
                  <article
                    className="rounded border border-term-line bg-term-raised p-2"
                    key={`${condition.name}-${index}`}
                  >
                    <p className="font-semibold">{condition.name}</p>
                    <p className="mt-1 text-term-muted">{condition.context}</p>
                  </article>
                ))
              ) : (
                <p className="text-term-muted">
                  Nenhum problema ou condição pôde ser consolidado a partir dos assessments
                  anteriores.
                </p>
              )}
            </div>
          </SummarySection>

          <div className="space-y-4">
            <SummarySection title="Resumo clínico breve">
              <p className="whitespace-pre-wrap">
                {props.summary.briefSummary || "Sem resumo clínico breve disponível."}
              </p>
            </SummarySection>

            <SummarySection title="Alergias e medicações">
              <p className="whitespace-pre-wrap">
                {props.summary.allergiesAndMedications ||
                  "Sem menções explícitas de alergias ou medicações nos SOAPs analisados."}
              </p>
            </SummarySection>

            <SummarySection title="História recente">
              <p className="whitespace-pre-wrap">
                {props.summary.recentHistory ||
                  "Sem histórico recente suficiente para síntese adicional."}
              </p>
            </SummarySection>
          </div>
        </div>
      ) : null}

      {showGenerateButton ? (
        <div className="flex justify-end">
          <button
            className="button-primary"
            disabled={props.isLoading}
            onClick={props.onGenerate}
            type="button"
          >
            {props.isLoading ? "Gerando..." : "Gerar resumo"}
          </button>
        </div>
      ) : null}
    </PluginCard>
  );
}
