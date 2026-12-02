import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useFetcher } from "react-router";

import { Icon } from "~/components/ui/icons";
import { useDraftGuard } from "~/components/windows/draft-guard";
import { useWindows } from "~/components/windows/window-provider";
import type { PatientSearchRow } from "~/lib/patient-search-view";
import { moveSelection } from "~/lib/windows/list-selection";
import { patientWindowId, SEARCH_WINDOW_ID } from "~/lib/windows/window-state";
import { cn } from "~/lib/utils";

type SearchResult = { patients: PatientSearchRow[]; total: number };

/** "1984-03-09" -> "09/03/1984", sem passar por Date (o fuso do navegador não pode mudar o dia). */
function formatBirthDate(value: string | null) {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return match ? `${match[3]}/${match[2]}/${match[1]}` : null;
}

/**
 * Janela "Buscar paciente" (⌘K): um campo para nome, CPF ou data de nascimento. ↑ ↓ escolhem,
 * ↵ abre o prontuário, Esc fecha. Sem texto, mostra o cadastro em ordem alfabética.
 */
export function SearchWindowContent(props: { blur: boolean }) {
  const { t } = useTranslation();
  const { close, open } = useWindows();
  const { openPatient } = useDraftGuard();
  const fetcher = useFetcher<SearchResult>();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const patients = fetcher.data?.patients ?? [];
  const total = fetcher.data?.total ?? 0;
  const sensitive = props.blur ? "privacy-blur" : undefined;

  useEffect(() => inputRef.current?.focus(), []);

  // Busca depois de uma pausa na digitação; a primeira (campo vazio) é imediata.
  useEffect(() => {
    const timeout = window.setTimeout(
      () => {
        fetcher.load(`/patients/search?q=${encodeURIComponent(query)}`);
        setSelected(0);
      },
      query ? 200 : 0,
    );
    return () => window.clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fetcher` muda a cada resposta
  }, [query]);

  // Abre direto, ou mostra a trava de rascunho; a janela só fecha se o prontuário abrir.
  function openRecord(patient: PatientSearchRow) {
    openPatient({ patientId: patient.id });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((current) => moveSelection(current, event.key, patients.length));
    } else if (event.key === "Enter" && patients[selected]) {
      event.preventDefault();
      openRecord(patients[selected]);
    }
  }

  return (
    <div onKeyDown={onKeyDown}>
      <div className="flex h-14 items-center gap-2 border-b border-term-line px-4">
        <Icon className="size-5 text-term-muted" name="search" />
        <input
          aria-label={t("search.label")}
          className="h-10 min-w-0 flex-1 border-0 bg-transparent p-0 text-lg placeholder:text-term-faint focus:ring-0"
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={t("search.placeholder")}
          ref={inputRef}
          value={query}
        />
      </div>
      <div className="flex h-10 items-center justify-between px-4 font-mono text-xs text-term-muted">
        <span role="status">{t(total === 1 ? "search.countOne" : "search.countMany", { count: total })}</span>
        <Link
          className="flex items-center gap-1 text-term-accent hover:underline"
          onClick={() => close(SEARCH_WINDOW_ID)}
          to="/patients/new"
        >
          <Icon className="size-4" name="plus" />
          {t("search.newPatient")}
        </Link>
      </div>
      <ul aria-label={t("search.results")} className="pb-2" role="listbox">
        {patients.map((patient, index) => {
          const active = index === selected;
          const birth = formatBirthDate(patient.birthDate);

          return (
            <li
              aria-selected={active}
              className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2", active ? "bg-term-raised" : "hover:bg-term-raised/60")}
              key={patient.id}
              onClick={() => setSelected(index)}
              onDoubleClick={() => openRecord(patient)}
              role="option"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full border border-term-line font-mono text-xs">
                {patient.initials}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate font-medium", sensitive)}>
                  {patient.name}
                  {patient.isDraft ? (
                    <span className="ml-2 font-mono text-xs uppercase text-term-warn">{t("search.pending")}</span>
                  ) : null}
                </span>
                <span className="block truncate font-mono text-xs text-term-muted">
                  {patient.age ?? t("search.noBirthDate")}
                  {birth ? <span className={sensitive}> · {birth}</span> : null}
                  {patient.identifier ? <span className={sensitive}> · {patient.identifier}</span> : null}
                </span>
              </span>
              <span className="flex shrink-0 gap-2 max-sm:basis-full max-sm:pl-12">
                {active ? (
                  <button
                    className="h-8 rounded bg-term-accent px-4 text-sm font-medium text-term-accent-ink hover:brightness-110"
                    onClick={() => openRecord(patient)}
                    type="button"
                  >
                    {t("search.openRecord")}
                  </button>
                ) : null}
                <button
                  className="grid h-8 place-items-center rounded border border-term-line px-4 text-sm hover:border-term-accent"
                  onClick={() => open(patientWindowId(patient.id))}
                  type="button"
                >
                  {t("search.details")}
                </button>
              </span>
            </li>
          );
        })}
        {fetcher.data && !patients.length ? (
          <li className="px-4 py-6 text-sm text-term-muted">{t("search.none")}</li>
        ) : null}
      </ul>
      <p className="border-t border-term-line px-4 py-2 font-mono text-xs text-term-faint">{t("search.hints")}</p>
    </div>
  );
}
