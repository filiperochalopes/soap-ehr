import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useRevalidator } from "react-router";

import { PatientContactSection, PatientPersonalSection } from "~/components/patient-form-editor";
import { useToast } from "~/components/toast";
import { useDraftGuard } from "~/components/windows/draft-guard";
import { PatientMergeSection } from "~/components/windows/patient-merge-section";
import { useCloseGuard, useWindows } from "~/components/windows/window-provider";
import { FormTab } from "~/components/workspace/form-frame";
import { clearEncryptedDraft, loadEncryptedDraft, persistEncryptedDraft } from "~/lib/encrypted-draft-storage";
import { fetchJson } from "~/lib/fetch-json";
import type { PatientDetails } from "~/lib/patient-details.server";
import {
  EMPTY_PATIENT_VALUES,
  formDataToValues,
  hasPatientChanges,
  parseStoredValues,
  type PatientEditableValues,
} from "~/lib/patient-form-values";
import { useBeforeUnloadWarning } from "~/lib/use-before-unload-warning";
import { patientWindowId } from "~/lib/windows/window-state";

type Load =
  | { status: "error" }
  | { status: "loading" }
  | {
      /** `null` no cadastro de um paciente novo, que ainda não existe no servidor. */
      details: PatientDetails | null;
      restored: boolean;
      /** O que está salvo (ou o formulário em branco, no cadastro novo): a base para saber se há alterações. */
      saved: PatientEditableValues;
      start: PatientEditableValues;
      status: "ready";
    };

type Tab = "contact" | "merge" | "personal";

/** Onde o rascunho das alterações do cadastro fica guardado; é separado do rascunho clínico do paciente. */
function draftKey(patientId: number | null) {
  return `patient-details:${patientId ?? "new"}`;
}

/**
 * Janela de cadastro: "Detalhes do paciente" (`patientId`) ou "Novo paciente" (`null`). Dados
 * pessoais e contato e, em paciente já cadastrado, situação (ativo/inativo) e mesclagem de
 * duplicados. Carrega e salva por JSON, sem sair do prontuário. As alterações viram rascunho cifrado
 * enquanto se digita, há aviso ao sair da página e pergunta ao fechar com alterações. Salvar o
 * cadastro nunca toca o rascunho clínico.
 */
export function PatientDetailsContent(props: { blur: boolean; patientId: number | null; windowId: string }) {
  const { patientId, windowId } = props;
  const { t } = useTranslation();
  const { close, open } = useWindows();
  const { openPatient } = useDraftGuard();
  const { showToast } = useToast();
  const revalidator = useRevalidator();
  const currentPatientId = Number(useParams().patientId);
  const formRef = useRef<HTMLFormElement>(null);
  const mounted = useRef(true);
  const hadChanges = useRef(false);

  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<Tab>("personal");
  const [current, setCurrent] = useState<PatientEditableValues | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Busca o cadastro e, se há rascunho guardado diferente dele, o devolve junto como ponto de partida. */
  const fetchDetails = useCallback(
    async (restoreDraft: boolean) => {
      const result = patientId === null ? null : await fetchJson<PatientDetails>(`/patients/${patientId}/details`);
      if (!mounted.current) {
        return;
      }

      if (result && (!result.ok || !result.data?.values)) {
        setLoad({ status: "error" });
        return;
      }

      const details = result?.data ?? null;
      const saved = details?.values ?? EMPTY_PATIENT_VALUES;
      let start = saved;
      let restored = false;

      if (restoreDraft) {
        const stored = await loadEncryptedDraft<{ values: string }>(draftKey(patientId));
        const draft = stored?.values ? parseStoredValues(stored.values) : null;
        if (draft && hasPatientChanges(saved, draft)) {
          start = draft;
          restored = true;
        }
      }

      if (mounted.current) {
        setCurrent(start);
        setLoad({ details, restored, saved, start, status: "ready" });
        setVersion((value) => value + 1);
      }
    },
    [patientId],
  );

  useEffect(() => {
    void fetchDetails(true);
  }, [fetchDetails]);

  const saved = load.status === "ready" ? load.saved : null;
  const dirty = Boolean(saved && current && hasPatientChanges(saved, current));

  /** Relê o que está no formulário (digitar, trocar a lista, remover ou adicionar linha). */
  const sync = useCallback(() => {
    if (formRef.current) {
      setCurrent(formDataToValues(new FormData(formRef.current)));
    }
  }, []);

  // O formulário foi remontado (carregou, salvou ou cancelou): lê o que ele mostra.
  useLayoutEffect(() => {
    if (load.status === "ready") {
      sync();
    }
  }, [load.status, sync, version]);

  // Autosave: enquanto há alterações, o rascunho cifrado é regravado; só é apagado se a pessoa desfez tudo.
  useEffect(() => {
    if (load.status !== "ready" || !current) {
      return;
    }

    if (dirty) {
      hadChanges.current = true;
      void persistEncryptedDraft(draftKey(patientId), { values: JSON.stringify(current) });
    } else if (hadChanges.current) {
      hadChanges.current = false;
      clearEncryptedDraft(draftKey(patientId));
    }
  }, [current, dirty, load.status, patientId]);

  useBeforeUnloadWarning(dirty);

  // X e Esc: com alterações, a janela pergunta antes de fechar (o rascunho fica guardado de qualquer forma).
  useCloseGuard(windowId, () => {
    if (!dirty) {
      return true;
    }

    setConfirmClose(true);
    return false;
  });

  function cancelChanges() {
    if (load.status !== "ready") {
      return;
    }

    hadChanges.current = false;
    clearEncryptedDraft(draftKey(patientId));
    setError(null);
    setCurrent(load.saved);
    setLoad({ ...load, restored: false, start: load.saved });
    setVersion((value) => value + 1);
  }

  /** Um campo obrigatório vazio numa aba escondida não pode ser focado, e o envio falharia calado: mostra a aba. */
  function validate(form: HTMLFormElement) {
    const invalid = form.querySelector(":invalid");
    if (!invalid) {
      return true;
    }

    const panel = invalid.closest<HTMLElement>("[data-tab]");
    if (panel?.dataset.tab && panel.dataset.tab !== tab) {
      setTab(panel.dataset.tab as Tab);
      window.setTimeout(() => form.reportValidity(), 0);
    } else {
      form.reportValidity();
    }
    return false;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (saving || !validate(form)) {
      return;
    }

    setSaving(true);
    setError(null);
    const result = await fetchJson<{ error?: string; ok?: boolean; patientId?: number }>(
      patientId === null ? "/patients/new" : `/patients/${patientId}/details`,
      { body: new FormData(form), method: "POST" },
    );
    if (!mounted.current) {
      return;
    }
    setSaving(false);

    if (result.ok && result.data.ok) {
      hadChanges.current = false;
      clearEncryptedDraft(draftKey(patientId));

      // Cadastrado: a janela cumpriu o papel e o prontuário do novo paciente abre (a trava de rascunho vale).
      if (patientId === null) {
        showToast({ message: t("patientNew.created"), tone: "info" });
        close(windowId);
        if (result.data.patientId) {
          openPatient({ patientId: result.data.patientId });
        }
        return;
      }

      showToast({ message: t("patientDetails.saved"), tone: "info" });
      // A barra do paciente e as listas relêem o cadastro; o formulário recomeça do que foi salvo.
      revalidator.revalidate();
      await fetchDetails(false);
      return;
    }

    // Falha: o texto digitado fica onde está, e o rascunho cifrado continua guardado.
    setError(result.data?.error || t("patientDetails.saveError"));
  }

  /** Mesclado: o cadastro foi o duplicado e não se edita mais (o que permaneceu é que vale). */
  function merged() {
    hadChanges.current = false;
    clearEncryptedDraft(draftKey(patientId));
    showToast({ message: t("patientDetails.merged"), tone: "info" });
    revalidator.revalidate();
    void fetchDetails(false);
  }

  const patient = load.status === "ready" ? load.details?.patient : null;
  const mergedInto = patient?.mergedInto ?? null;
  const initialValues = load.status === "ready" ? load.start : null;

  return (
    <div className="flex min-h-full flex-col">
      {load.status === "loading" ? (
        <p className="p-6 text-term-muted" role="status">
          {t("patientDetails.loading")}
        </p>
      ) : null}

      {load.status === "error" ? (
        <div className="space-y-4 p-6" role="alert">
          <p className="text-term-warn">{t("patientDetails.loadError")}</p>
          <button
            className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={() => {
              setLoad({ status: "loading" });
              void fetchDetails(true);
            }}
            type="button"
          >
            {t("patientDetails.retry")}
          </button>
        </div>
      ) : null}

      {load.status === "ready" && mergedInto ? (
        <div className="space-y-4 p-6">
          <p>{t("patientDetails.mergedNotice", { name: mergedInto.name })}</p>
          <button
            className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={() => open(patientWindowId(mergedInto.id))}
            type="button"
          >
            {t("patientDetails.openMerged")}
          </button>
        </div>
      ) : null}

      {load.status === "ready" && !mergedInto && initialValues ? (
        <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={save} ref={formRef}>
          <div className="flex items-end border-b border-term-line px-4">
            <div role="tablist">
              <FormTab active={tab === "personal"} onClick={() => setTab("personal")}>
                {t("patientDetails.tabPersonal")}
              </FormTab>
              <FormTab active={tab === "contact"} onClick={() => setTab("contact")}>
                {t("patientDetails.tabContact")}
              </FormTab>
              {patientId !== null && patient?.active ? (
                <FormTab active={tab === "merge"} onClick={() => setTab("merge")}>
                  {t("patientDetails.tabMerge")}
                </FormTab>
              ) : null}
            </div>
          </div>

          {patient?.replaces.length ? (
            <p className="mx-4 mt-4 text-sm text-term-muted">
              {t("patientDetails.replaces", { names: patient.replaces.map((replaced) => replaced.name).join(", ") })}
            </p>
          ) : null}

          {load.restored ? (
            <p className="mx-4 mt-4 rounded border border-term-accent/40 px-4 py-2 text-sm">{t("patientDetails.restored")}</p>
          ) : null}

          <div
            className="min-h-0 flex-1 space-y-8 overflow-y-auto p-4"
            key={`${patientId}-${version}`}
            onChange={sync}
            onClick={() => window.setTimeout(sync, 0)}
            onInput={sync}
          >
            <div data-tab="personal" hidden={tab !== "personal"}>
              <PatientPersonalSection initialValues={initialValues} showActiveField={patientId !== null} />
            </div>
            <div data-tab="contact" hidden={tab !== "contact"}>
              <PatientContactSection initialValues={initialValues} />
            </div>
            {patientId !== null && patient?.active ? (
              <div data-tab="merge" hidden={tab !== "merge"}>
                <PatientMergeSection blur={props.blur} onMerged={merged} patientId={patientId} patientName={patient.name} />
              </div>
            ) : null}
          </div>

          {/* Rodapé fixo: os avisos ficam junto dos botões, sempre à vista, sem depender da rolagem. */}
          <div className="sticky bottom-0 border-t border-term-line bg-term-panel">
            {error ? (
              <p className="m-4 mb-0 rounded border border-term-danger/40 px-4 py-2 text-sm text-term-danger" role="alert">
                {error}
              </p>
            ) : null}

            {confirmClose ? (
              <div className="m-4 mb-0 space-y-2 rounded border border-term-warn/40 p-4" role="alertdialog" aria-label={t("patientDetails.closeTitle")}>
                <p className="font-medium text-term-warn">{t("patientDetails.closeTitle")}</p>
                <p className="text-sm text-term-muted">{t("patientDetails.closeBody")}</p>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
                    onClick={() => setConfirmClose(false)}
                    type="button"
                  >
                    {t("patientDetails.keepEditing")}
                  </button>
                  <button
                    className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
                    onClick={() => close(windowId)}
                    type="button"
                  >
                    {t("patientDetails.closeAnyway")}
                  </button>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 p-4">
            <span className="mr-auto flex items-center gap-2 font-mono text-xs text-term-muted" role="status">
              <span className={dirty ? "size-2 rounded-full bg-term-warn" : "size-2 rounded-full bg-term-faint"} />
              {dirty ? t("patientDetails.unsaved") : t("patientDetails.noChanges")}
            </span>
            {patientId !== null && patientId !== currentPatientId ? (
              <button
                className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
                onClick={() => openPatient({ patientId })}
                type="button"
              >
                {t("patientDetails.openRecord")}
              </button>
            ) : null}
            <button
              className="h-10 rounded border border-term-line px-4 hover:border-term-accent disabled:opacity-50"
              disabled={!dirty || saving}
              onClick={cancelChanges}
              type="button"
            >
              {t("patientDetails.cancel")}
            </button>
            <button
              className="h-10 rounded bg-term-accent px-4 font-medium text-term-accent-ink hover:brightness-110 disabled:opacity-50"
              disabled={!dirty || saving}
              type="submit"
            >
              {saving ? t("patientDetails.saving") : patientId === null ? t("patientNew.save") : t("patientDetails.save")}
            </button>
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
}
