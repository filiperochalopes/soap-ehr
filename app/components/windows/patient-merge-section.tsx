import { useState } from "react";
import { useTranslation } from "react-i18next";

import { fetchJson } from "~/lib/fetch-json";
import { formatBirthDate, type PatientSearchRow } from "~/lib/patient-search-view";
import { usePatientSearch } from "~/lib/use-patient-search";
import { cn } from "~/lib/utils";

/**
 * Aba "Mesclar" da janela de detalhes: o cadastro duplicado escolhe o cadastro que permanece. O
 * duplicado fica inativo e aponta para o escolhido; os registros clínicos continuam onde estão. Pede
 * confirmação antes de enviar, porque desfazer não é uma ação da interface.
 */
export function PatientMergeSection(props: {
  blur: boolean;
  onMerged: (targetPatientId: number) => void;
  patientId: number;
  patientName: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<PatientSearchRow | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searching = query.trim().length > 0;
  const { failed, result } = usePatientSearch(query.trim(), searching);
  const candidates = searching ? (result?.patients.filter((patient) => patient.id !== props.patientId) ?? []) : [];
  const sensitive = props.blur ? "privacy-blur" : undefined;

  async function merge() {
    if (!target || merging) {
      return;
    }

    setMerging(true);
    setError(null);
    const response = await fetchJson<{ error?: string; ok?: boolean }>(`/patients/${props.patientId}/merge`, {
      body: new URLSearchParams({ targetPatientId: String(target.id) }),
      method: "POST",
    });
    setMerging(false);

    if (response.ok && response.data.ok) {
      props.onMerged(target.id);
      return;
    }

    setConfirming(false);
    setError(response.data?.error || t("patientMerge.error"));
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-term-muted">{t("patientMerge.intro", { name: props.patientName })}</p>

      <input
        aria-label={t("patientMerge.search")}
        className="w-full"
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setTarget(null);
          setConfirming(false);
        }}
        // Esta aba fica dentro do formulário do cadastro: Enter na busca não pode salvá-lo.
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
          }
        }}
        placeholder={t("patientMerge.search")}
        value={query}
      />

      <ul aria-label={t("patientMerge.results")} className="space-y-2" role="listbox">
        {candidates.map((patient) => {
          const selected = target?.id === patient.id;
          const birth = formatBirthDate(patient.birthDate);

          return (
            <li
              aria-selected={selected}
              className={cn(
                "cursor-pointer rounded border px-4 py-2",
                selected ? "border-term-accent bg-term-raised" : "border-term-line hover:border-term-accent",
              )}
              key={patient.id}
              onClick={() => {
                setTarget(patient);
                setConfirming(false);
              }}
              role="option"
            >
              <span className={cn("block font-medium", sensitive)}>{patient.name}</span>
              <span className="block font-mono text-xs text-term-muted">
                {patient.age ?? t("search.noBirthDate")}
                {birth ? <span className={sensitive}> · {birth}</span> : null}
                {patient.identifier ? <span className={sensitive}> · {patient.identifier}</span> : null}
              </span>
            </li>
          );
        })}
        {searching && result && !candidates.length && !failed ? (
          <li className="text-sm text-term-muted">{t("patientMerge.none")}</li>
        ) : null}
        {failed ? (
          <li className="text-sm text-term-warn" role="alert">
            {t("search.failed")}
          </li>
        ) : null}
      </ul>

      {error ? (
        <p className="rounded border border-term-danger/40 px-4 py-2 text-sm text-term-danger" role="alert">
          {error}
        </p>
      ) : null}

      {target ? (
        <div className="space-y-3 rounded border border-term-warn/40 p-4">
          <p className="text-sm">
            {t("patientMerge.confirm", { source: props.patientName, target: target.name })}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            {confirming ? (
              <button
                className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
                disabled={merging}
                onClick={() => setConfirming(false)}
                type="button"
              >
                {t("patientMerge.back")}
              </button>
            ) : null}
            <button
              className="h-10 rounded bg-term-warn px-4 font-medium text-term-accent-ink hover:brightness-110 disabled:opacity-50"
              disabled={merging}
              onClick={() => (confirming ? void merge() : setConfirming(true))}
              type="button"
            >
              {merging ? t("patientMerge.merging") : confirming ? t("patientMerge.confirmAction") : t("patientMerge.action")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
