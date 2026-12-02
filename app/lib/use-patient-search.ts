import { useEffect, useState } from "react";

import { fetchJson } from "~/lib/fetch-json";
import type { PatientSearchRow } from "~/lib/patient-search-view";

export type PatientSearchResult = { patients: PatientSearchRow[]; total: number };

/**
 * Busca de pacientes pela rota da janela ⌘K, com pausa na digitação (a consulta vazia é imediata).
 * Só vale a resposta da última consulta, e uma falha vira `failed` em vez de cair na tela de erro
 * (AGENTS.md); os resultados anteriores continuam à vista.
 */
export function usePatientSearch(query: string, enabled = true) {
  const [state, setState] = useState<{ failed: boolean; result: PatientSearchResult | null }>({ failed: false, result: null });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;
    const timeout = window.setTimeout(
      async () => {
        const response = await fetchJson<PatientSearchResult>(`/patients/search?q=${encodeURIComponent(query)}`);
        if (cancelled) {
          return;
        }

        setState((current) => (response.ok ? { failed: false, result: response.data } : { failed: true, result: current.result }));
      },
      query ? 200 : 0,
    );

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [enabled, query]);

  return state;
}
