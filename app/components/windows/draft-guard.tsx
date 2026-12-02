import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useWindows } from "~/components/windows/window-provider";
import { hasStoredDraft, patientDraftPrefix } from "~/lib/encrypted-draft-storage";
import { decideOpenPatient, patientRecordPath } from "~/lib/windows/draft-lock";
import { AGENDA_WINDOW_ID, PREVIEW_WINDOW_ID, SEARCH_WINDOW_ID } from "~/lib/windows/window-state";

/** Id do formulário de atendimento (SOAP ou narrativa) que "Salvar e abrir" envia. */
export const ENCOUNTER_FORM_ID = "encounter-form";

/**
 * Envia o formulário do atendimento pelo mesmo caminho do botão Salvar. Falta campo obrigatório: o
 * navegador mostra onde, nada é enviado e o rascunho segue como está (devolve false).
 */
export function submitEncounterForm(): boolean {
  const form = document.getElementById(ENCOUNTER_FORM_ID);
  if (!(form instanceof HTMLFormElement) || !form.reportValidity()) {
    return false;
  }

  form.requestSubmit();
  return true;
}

type OpenTarget = { appointmentId?: number | null; patientId: number };

type DraftGuardApi = {
  /** Descarta o destino que esperava o salvamento (o salvamento falhou ou a pessoa desistiu). */
  cancelPendingOpen: () => void;
  /** Destino guardado por "Salvar e abrir"; a rota o usa quando o salvamento é confirmado. */
  consumePendingOpen: () => string | null;
  /** Abre o prontuário do paciente, ou mostra a trava se há rascunho não salvo de outro paciente. */
  openPatient: (target: OpenTarget) => void;
  /** O prontuário na tela avisa qual paciente é (null ao sair) e se há texto sendo escrito. */
  setCurrentPatient: (patientId: number | null) => void;
  setLiveDraft: (live: boolean) => void;
};

const DraftGuardContext = createContext<DraftGuardApi | null>(null);

/**
 * Trava de rascunho. Vive na casca para valer para qualquer caminho até outro prontuário (busca,
 * agenda). Não há "descartar": o rascunho continua guardado e só some num salvamento confirmado.
 */
export function DraftGuardProvider({ children }: { children: ReactNode }) {
  const { close } = useWindows();
  const navigate = useNavigate();
  const current = useRef<{ liveDraft: boolean; patientId: number | null }>({ liveDraft: false, patientId: null });
  const pending = useRef<string | null>(null);
  const [lockedTo, setLockedTo] = useState<string | null>(null);

  // A busca e a agenda cumpriram o papel (escolher o paciente) e a pré-visualização era do
  // prontuário que estava aberto: ao abrir outro, as três saem.
  const closeCoveringWindows = useCallback(() => {
    close(SEARCH_WINDOW_ID);
    close(AGENDA_WINDOW_ID);
    close(PREVIEW_WINDOW_ID);
  }, [close]);

  const go = useCallback(
    (path: string) => {
      closeCoveringWindows();
      navigate(path);
    },
    [closeCoveringWindows, navigate],
  );

  const openPatient = useCallback(
    (target: OpenTarget) => {
      const path = patientRecordPath(target.patientId, target.appointmentId);
      const { liveDraft, patientId } = current.current;
      const decision = decideOpenPatient({
        currentPatientId: patientId,
        liveDraft,
        storedDraft: patientId !== null && hasStoredDraft(patientDraftPrefix(patientId)),
        targetPatientId: target.patientId,
      });

      if (decision === "lock") {
        setLockedTo(path);
      } else {
        go(path);
      }
    },
    [go],
  );

  const api = useMemo<DraftGuardApi>(
    () => ({
      cancelPendingOpen: () => {
        pending.current = null;
      },
      consumePendingOpen: () => {
        const path = pending.current;
        pending.current = null;
        if (path) {
          closeCoveringWindows();
        }
        return path;
      },
      openPatient,
      setCurrentPatient: (patientId) => {
        current.current.patientId = patientId;
        if (patientId === null) {
          current.current.liveDraft = false;
        }
      },
      setLiveDraft: (live) => {
        current.current.liveDraft = live;
      },
    }),
    [closeCoveringWindows, openPatient],
  );

  function saveAndOpen() {
    const target = lockedTo;
    setLockedTo(null);

    if (target) {
      // Marcado antes do envio: a resposta do salvamento é que libera a abertura.
      pending.current = target;
      if (!submitEncounterForm()) {
        pending.current = null;
      }
    }
  }

  return (
    <DraftGuardContext.Provider value={api}>
      {children}
      {lockedTo ? <DraftLockDialog onKeepWriting={() => setLockedTo(null)} onSaveAndOpen={saveAndOpen} /> : null}
    </DraftGuardContext.Provider>
  );
}

function DraftLockDialog(props: { onKeepWriting: () => void; onSaveAndOpen: () => void }) {
  const { t } = useTranslation();
  const keepRef = useRef<HTMLButtonElement>(null);
  const onKeepWriting = useRef(props.onKeepWriting);
  onKeepWriting.current = props.onKeepWriting;

  // O foco começa no botão seguro (continuar escrevendo); Esc faz o mesmo. `defaultPrevented`
  // impede que o mesmo Esc feche também uma janela por trás.
  useEffect(() => {
    keepRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onKeepWriting.current();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <div
        aria-describedby="draft-lock-body"
        aria-labelledby="draft-lock-title"
        aria-modal="true"
        className="w-full max-w-md rounded border border-term-line bg-term-panel p-6 shadow-2xl shadow-black/40"
        role="alertdialog"
      >
        <h2 className="text-xl font-medium" id="draft-lock-title">
          {t("draftLock.title")}
        </h2>
        <p className="mt-2 text-term-muted" id="draft-lock-body">
          {t("draftLock.body")}
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={props.onKeepWriting}
            ref={keepRef}
            type="button"
          >
            {t("draftLock.keepWriting")}
          </button>
          <button
            className="h-10 rounded bg-term-accent px-4 font-medium text-term-accent-ink hover:brightness-110"
            onClick={props.onSaveAndOpen}
            type="button"
          >
            {t("draftLock.saveAndOpen")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function useDraftGuard(): DraftGuardApi {
  const api = useContext(DraftGuardContext);
  if (!api) {
    throw new Error("useDraftGuard must be used inside DraftGuardProvider");
  }

  return api;
}

/** O prontuário na tela declara de qual paciente é, para a trava saber quando outro é aberto. */
export function useCurrentPatientRecord(patientId: number) {
  const { setCurrentPatient } = useDraftGuard();

  useEffect(() => {
    setCurrentPatient(patientId);
    return () => setCurrentPatient(null);
  }, [patientId, setCurrentPatient]);
}

/** O formulário de atendimento declara se há texto sendo escrito. */
export function useReportLiveDraft(live: boolean) {
  const { setLiveDraft } = useDraftGuard();

  useEffect(() => {
    setLiveDraft(live);
    return () => setLiveDraft(false);
  }, [live, setLiveDraft]);
}
