import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Link,
  isRouteErrorResponse,
  redirect,
  useActionData,
  useLoaderData,
  useNavigate,
  useRouteError,
  useSearchParams,
} from "react-router";
import { ZodError } from "zod";

import { type ClinicalHistoryItem } from "~/components/clinical-history";
import { AttachmentsCard } from "~/components/attachments/AttachmentsCard";
import { Icon } from "~/components/ui/icons";
import { useCurrentPatientRecord, useDraftGuard, useReportLiveDraft } from "~/components/windows/draft-guard";
import { FormFrame, FormTab, NoteSection } from "~/components/workspace/form-frame";
import { HistoryPanel } from "~/components/workspace/history-panel";
import { PatientBar } from "~/components/workspace/patient-bar";
import { PluginBoundary } from "~/components/workspace/plugin-boundary";
import { PreviewButton } from "~/components/windows/preview-window";
import { PluginsPanel, type PluginsTab } from "~/components/workspace/plugins-panel";
import { SplitLayout } from "~/components/workspace/split-layout";
import { useToast } from "~/components/toast";
import { requireUserSession } from "~/lib/auth.server";
import { formatEncounterDay } from "~/lib/encounter-date";
import { useBeforeUnloadWarning } from "~/lib/use-before-unload-warning";
import { narrativePreviewParts, previewStore, soapPreviewParts } from "~/lib/windows/preview";
import {
  clearEncryptedDraft,
  loadEncryptedDraft,
  migratePlainSessionDraft,
  patientDraftPrefix,
  persistEncryptedDraft,
} from "~/lib/encrypted-draft-storage";
import {
  createNarrativeComposition,
  createSoapComposition,
  getPatientClinicalCompositions,
} from "~/lib/ehr/compositions.server";
import { scheduleEnrichment } from "~/lib/enrichment/schedule.server";
import { prisma } from "~/lib/prisma.server";
import {
  consumePendingDocsWebhookSuggestions,
  getDocsAppOrigin,
  getDocsIntegrationSettings,
  listPendingDocsWebhookSuggestions,
} from "~/lib/plugins/docs/integration.server";
import { getPatientPersonalDataPrivacy, getUiTimeZone } from "~/lib/settings.server";
import { soapPlugins } from "~/lib/soap-plugins/registry";
import { parseNarrativeForm } from "~/lib/validation/narrative";
import { parseSoapForm } from "~/lib/validation/soap";
import {
  formatDateTime,
  formatPatientAge,
  toDateTimeLocalValue,
} from "~/lib/utils";

type SoapDraftState = {
  assessment: string;
  encounteredAt: string;
  objective: string;
  plan: string;
  subjective: string;
};

type NarrativeDraftState = {
  body: string;
  encounteredAt: string;
  title: string;
};

type LinkedAppointment = {
  appointmentType: string;
  end: Date | string;
  id: number;
  start: Date | string;
  status: string;
};

type PreviousNote = ClinicalHistoryItem;

type DocsIntegrationState = {
  available: boolean;
  configured: boolean;
  medicalCertificateTemplateId: string;
  origin: string | null;
};

type DocsSuggestion = {
  documentType?: string;
  id?: number;
  text: string;
};

function parseOptionalPositiveInt(value: FormDataEntryValue | string | null) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getErrorMessage(error: unknown) {
  if (isRouteErrorResponse(error)) {
    return error.status === 404
      ? "Registro não encontrado."
      : String(error.data || error.statusText || "A tela encontrou uma falha.");
  }

  return error instanceof Error ? error.message : "A tela encontrou uma falha.";
}

function readDocsSuggestionMessage(value: unknown): DocsSuggestion | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const data = value as Record<string, unknown>;
  if (data.type !== "docs.clinical-note") {
    return null;
  }

  const clinicalNote =
    typeof data.clinicalNote === "string"
      ? data.clinicalNote
      : typeof data.text === "string"
        ? data.text
        : "";

  const text = clinicalNote.trim();
  if (!text) {
    return null;
  }

  return {
    documentType:
      typeof data.documentType === "string" ? data.documentType : undefined,
    text,
  };
}

function DocsDocumentLauncher(props: {
  docsIntegration: DocsIntegrationState;
  patientBirthDate?: Date | string | null;
  patientId: number;
}) {
  const [open, setOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const launcherRef = useRef<HTMLDivElement>(null);

  const configured = props.docsIntegration.available && props.docsIntegration.configured;
  const enabled = configured && Boolean(props.patientBirthDate);
  const options: Array<{
    disabled?: boolean;
    label: string;
    numberShortcut: string;
    shortcut: string;
    shortcutLabel: string;
    value: string;
  }> = [
    {
      label: "Prescrição",
      numberShortcut: "1",
      shortcut: "p",
      shortcutLabel: "P",
      value: "prescription",
    },
    {
      label: "Solicitação de exames",
      numberShortcut: "2",
      shortcut: "r",
      shortcutLabel: "R",
      value: "service-request",
    },
    {
      disabled: !props.docsIntegration.medicalCertificateTemplateId,
      label: "Atestado",
      numberShortcut: "3",
      shortcut: "a",
      shortcutLabel: "A",
      value: "medical-certificate",
    },
    {
      label: "Documento genérico",
      numberShortcut: "4",
      shortcut: "d",
      shortcutLabel: "D",
      value: "generic-document",
    },
  ];

  function openDocument(documentType: string) {
    const targetName = `docs-${documentType}-${Date.now()}`;
    window.open("about:blank", targetName);

    const form = document.createElement("form");
    form.action = `/patients/${props.patientId}/docs`;
    form.method = "post";
    form.target = targetName;
    form.style.display = "none";

    const input = document.createElement("input");
    input.name = "documentType";
    input.value = documentType;
    form.appendChild(input);

    document.body.appendChild(form);
    form.submit();
    form.remove();
    setOpen(false);
  }

  function selectOption(option: (typeof options)[number]) {
    if (!enabled || option.disabled) {
      return;
    }

    openDocument(option.value);
  }

  function toggleOpen() {
    if (!enabled) {
      return;
    }

    const rect = launcherRef.current?.getBoundingClientRect();
    if (rect) {
      setDropUp(window.innerHeight - rect.bottom < 260);
    }
    setOpen((current) => !current);
  }

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: PointerEvent) {
      if (
        launcherRef.current &&
        !launcherRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }

      const pressed = event.key.toLowerCase();
      const option = options.find(
        (item) => item.shortcut === pressed || item.numberShortcut === pressed,
      );
      if (option) {
        event.preventDefault();
        selectOption(option);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [enabled, open, options]);

  if (!configured) {
    return null;
  }

  return (
    <div className="relative inline-block w-56" ref={launcherRef}>
      <button
        aria-expanded={open}
        className={[
          "inline-flex h-10 w-full items-center justify-center gap-2 rounded border px-4 text-sm font-medium transition",
          enabled
            ? "border-term-line hover:border-term-accent"
            : "cursor-not-allowed border-term-line text-term-faint opacity-70",
        ].join(" ")}
        disabled={!enabled}
        onClick={toggleOpen}
        title={
          !props.patientBirthDate
            ? "Informe a data de nascimento do paciente."
            : "Gerar documento no Docs"
        }
        type="button"
      >
        <svg
          aria-hidden="true"
          fill="none"
          height="16"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
          width="16"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
          <path d="M8 13h8" />
          <path d="M8 17h5" />
        </svg>
        Gerar documento
        <svg
          aria-hidden="true"
          className={["transition-transform", open ? "rotate-180" : ""].join(" ")}
          fill="none"
          height="16"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
          width="16"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open ? (
        <div
          className={[
            "absolute right-0 z-30 w-full min-w-64 overflow-hidden rounded border border-term-line bg-term-panel p-1 shadow-2xl shadow-black/40",
            dropUp ? "bottom-full mb-2" : "top-full mt-2",
          ].join(" ")}
        >
          {options.map((option) => (
            <button
              className="flex w-full items-center justify-between gap-3 rounded px-3 py-2 text-left text-sm transition hover:bg-term-raised disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!enabled || option.disabled}
              key={option.value}
              onClick={() => selectOption(option)}
              type="button"
            >
              <span>
                {option.label === "Prescrição" ? (
                  <>
                    <span className="underline underline-offset-4">P</span>rescrição
                  </>
                ) : option.label === "Solicitação de exames" ? (
                  <>
                    Solicitação de exames <span className="underline underline-offset-4">R</span>
                  </>
                ) : option.label === "Atestado" ? (
                  <>
                    <span className="underline underline-offset-4">A</span>testado
                  </>
                ) : (
                  <>
                    <span className="underline underline-offset-4">D</span>ocumento genérico
                  </>
                )}
              </span>
              <span className="rounded bg-term-raised px-2 py-0.5 font-mono text-xs">
                {option.numberShortcut}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SoapNoteForm(props: {
  attachmentDraftKey: string;
  defaultEncounteredAt: string;
  docsIntegration: DocsIntegrationState;
  initialDocsSuggestions: DocsSuggestion[];
  linkedAppointment: LinkedAppointment | null;
  onAttach: () => void;
  patientBirthDate?: Date | string | null;
  patientId: number;
  resetDraft: boolean;
  tabs: ReactNode;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const storageKey = props.linkedAppointment
    ? `${patientDraftPrefix(props.patientId)}appointment:${props.linkedAppointment.id}:draft:soap`
    : `${patientDraftPrefix(props.patientId)}draft:soap`;
  const baselineRef = useRef(props.defaultEncounteredAt);
  const emptyState: SoapDraftState = {
    assessment: "",
    encounteredAt: baselineRef.current,
    objective: "",
    plan: "",
    subjective: "",
  };
  const [formState, setFormState] = useState<SoapDraftState>(emptyState);
  const [draftRestored, setDraftRestored] = useState(false);
  const draftHadContentRef = useRef(false);
  const [docsSuggestion, setDocsSuggestion] = useState<DocsSuggestion | null>(
    props.initialDocsSuggestions[0] ?? null,
  );
  const { showToast } = useToast();

  useEffect(() => {
    let cancelled = false;
    setDraftRestored(false);
    draftHadContentRef.current = false;
    // A data de referência é a do momento em que o rascunho é carregado ou reiniciado. Recalculá-la
    // a cada revalidação da tela (por exemplo ao salvar o cadastro numa janela) faria um formulário
    // vazio parecer um rascunho, e a trava de rascunho abriria sem texto nenhum.
    baselineRef.current = props.defaultEncounteredAt;
    const empty = { ...emptyState, encounteredAt: props.defaultEncounteredAt };

    if (props.resetDraft) {
      clearEncryptedDraft(storageKey);
      setFormState(empty);
      // O salvamento já marcou como consumidas as sugestões do Docs pendentes; sem isto o box ficava
      // na tela e inseria, no atendimento seguinte, um texto que pertencia ao que acabou de ser salvo.
      setDocsSuggestion(null);
      setDraftRestored(true);
      return;
    }

    async function restoreDraft() {
      const restored =
        (await loadEncryptedDraft<SoapDraftState>(storageKey)) ??
        (await migratePlainSessionDraft<SoapDraftState>(storageKey));

      if (!cancelled) {
        setFormState(restored ? { ...empty, ...restored } : empty);
        setDraftRestored(true);
      }
    }

    void restoreDraft();
    return () => {
      cancelled = true;
    };
  }, [props.resetDraft, storageKey]);

  const hasUnsavedChanges =
    formState.assessment.trim().length > 0 ||
    formState.encounteredAt !== baselineRef.current ||
    formState.objective.trim().length > 0 ||
    formState.plan.trim().length > 0 ||
    formState.subjective.trim().length > 0;

  // Persist only after the async restore settles, and clear only when the
  // user actively emptied fields that had content. Clearing on the initial
  // empty state would delete the stored draft before it could be restored.
  useEffect(() => {
    if (!draftRestored) {
      return;
    }

    if (hasUnsavedChanges) {
      draftHadContentRef.current = true;
      void persistEncryptedDraft(storageKey, formState);
      return;
    }

    if (draftHadContentRef.current) {
      draftHadContentRef.current = false;
      clearEncryptedDraft(storageKey);
    }
  }, [draftRestored, formState, hasUnsavedChanges, storageKey]);

  useBeforeUnloadWarning(hasUnsavedChanges);
  useReportLiveDraft(hasUnsavedChanges);

  // A janela "Pré-visualizar" lê daqui o que está sendo escrito.
  useEffect(() => {
    previewStore.patch({
      encounteredAt: formState.encounteredAt,
      parts: soapPreviewParts(formState, {
        assessment: t("history.sectionA"),
        objective: t("history.sectionO"),
        plan: t("history.sectionP"),
        subjective: t("history.sectionS"),
      }),
    });
  }, [formState, t]);

  useEffect(() => {
    if (!docsSuggestion && props.initialDocsSuggestions[0]) {
      setDocsSuggestion(props.initialDocsSuggestions[0]);
    }
  }, [docsSuggestion, props.initialDocsSuggestions]);

  useEffect(() => {
    if (!props.docsIntegration.origin) {
      return;
    }

    function handleMessage(event: MessageEvent) {
      if (event.origin !== props.docsIntegration.origin) {
        return;
      }

      const suggestion = readDocsSuggestionMessage(event.data);
      if (!suggestion) {
        return;
      }

      setDocsSuggestion(suggestion);
      showToast({
        message: "O Docs retornou uma sugestão de conduta para inserir no SOAP.",
      });
    }

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [props.docsIntegration.origin, showToast]);

  useEffect(() => {
    if (!props.docsIntegration.configured) {
      return;
    }

    let cancelled = false;

    async function refreshWebhookSuggestions() {
      try {
        const response = await fetch(`/patients/${props.patientId}/docs/events`);
        if (!response.ok) {
          return;
        }

        const payload = (await response.json()) as {
          suggestions?: DocsSuggestion[];
        };
        const suggestion = payload.suggestions?.[0];
        if (!suggestion || cancelled) {
          return;
        }

        setDocsSuggestion((current) => {
          if (current?.id && current.id === suggestion.id) {
            return current;
          }

          showToast({
            message: "O Docs enviou uma conduta pelo webhook.",
            tone: "info",
          });
          return suggestion;
        });
      } catch {
        // Polling errors should not interrupt clinical note editing.
      }
    }

    const interval = window.setInterval(refreshWebhookSuggestions, 5000);
    void refreshWebhookSuggestions();

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [props.docsIntegration.configured, props.patientId, showToast]);

  function consumeSuggestion(suggestion: DocsSuggestion) {
    if (!suggestion.id) {
      return;
    }

    const formData = new FormData();
    formData.set("eventId", String(suggestion.id));
    void fetch(`/patients/${props.patientId}/docs/events`, {
      body: formData,
      method: "POST",
    }).catch(() => {
      // Falha de rede ao consumir a sugestão não pode interromper a edição.
    });
  }

  function insertDocsSuggestion() {
    if (!docsSuggestion) {
      return;
    }

    setFormState((current) => ({
      ...current,
      plan: [current.plan.trim(), docsSuggestion.text].filter(Boolean).join("\n\n"),
    }));
    consumeSuggestion(docsSuggestion);
    setDocsSuggestion(null);
  }

  return (
    <FormFrame
      actions={
        <>
          <button
            className="flex h-10 items-center gap-2 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={props.onAttach}
            type="button"
          >
            <Icon className="size-5" name="clip" />
            {t("soapForm.attach")}
          </button>
          <PreviewButton />
          <DocsDocumentLauncher
            docsIntegration={props.docsIntegration}
            patientBirthDate={props.patientBirthDate}
            patientId={props.patientId}
          />
          <button
            className="ml-auto flex h-10 items-center gap-2 rounded bg-term-accent px-6 font-medium text-term-accent-ink hover:brightness-110"
            title={t("soapForm.saveShortcut")}
            type="submit"
          >
            {t("soapForm.save")}
            <Icon className="size-4" name="enter" />
          </button>
        </>
      }
      draftActive={hasUnsavedChanges}
      tabs={props.tabs}
    >
      <input name="noteType" type="hidden" value="soap" />
      <input name="attachmentDraftKey" type="hidden" value={props.attachmentDraftKey} />
      {props.linkedAppointment ? (
        <input name="appointmentId" type="hidden" value={props.linkedAppointment.id} />
      ) : null}
      {props.linkedAppointment ? (
        <p className="rounded border border-term-accent/40 px-4 py-2 text-sm">
          Consulta de {formatDateTime(props.linkedAppointment.start, { timeZone: props.timeZone })} vinculada
          ({props.linkedAppointment.appointmentType}). Salvar este atendimento marca a consulta como realizada.
        </p>
      ) : null}
      <label className="block max-w-xs">
        <span className="field-label">Data e hora do atendimento</span>
        <input
          name="encounteredAt"
          required
          type="datetime-local"
          value={formState.encounteredAt}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setFormState((current) => ({ ...current, encounteredAt: value }));
          }}
        />
      </label>
      <NoteSection
        name="subjective"
        num="01 / S"
        onChange={(value) => setFormState((current) => ({ ...current, subjective: value }))}
        placeholder="Queixa, história, contexto…"
        required
        title={t("history.sectionS")}
        value={formState.subjective}
      />
      <NoteSection
        name="objective"
        num="02 / O"
        onChange={(value) => setFormState((current) => ({ ...current, objective: value }))}
        placeholder="Exame físico, sinais vitais, exames…"
        required
        title={t("history.sectionO")}
        value={formState.objective}
      />
      <NoteSection
        name="assessment"
        num="03 / A"
        onChange={(value) => setFormState((current) => ({ ...current, assessment: value }))}
        placeholder="Hipóteses, problemas, evolução…"
        required
        title={t("history.sectionA")}
        value={formState.assessment}
      />
      <NoteSection
        name="plan"
        num="04 / P"
        onChange={(value) => setFormState((current) => ({ ...current, plan: value }))}
        placeholder="Conduta, prescrição, retorno…"
        required
        title={t("history.sectionP")}
        value={formState.plan}
      />
      {docsSuggestion ? (
        <div className="space-y-2 rounded border border-term-accent/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div>
              <p className="text-sm font-semibold">Sugestão do Docs para conduta</p>
              <p className="text-xs text-term-muted">Revise antes de inserir no campo Plano.</p>
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
              <button className="button-tonal-emerald" onClick={insertDocsSuggestion} type="button">
                Inserir na conduta
              </button>
              <button
                className="button-secondary"
                onClick={() => {
                  consumeSuggestion(docsSuggestion);
                  setDocsSuggestion(null);
                }}
                type="button"
              >
                Descartar
              </button>
            </div>
          </div>
          <textarea readOnly value={docsSuggestion.text} />
        </div>
      ) : null}
    </FormFrame>
  );
}

function NarrativeNoteForm(props: {
  attachmentDraftKey: string;
  defaultEncounteredAt: string;
  onAttach: () => void;
  patientId: number;
  resetDraft: boolean;
  tabs: ReactNode;
}) {
  const { t } = useTranslation();
  const storageKey = `${patientDraftPrefix(props.patientId)}draft:narrative`;
  const baselineRef = useRef(props.defaultEncounteredAt);
  const emptyState: NarrativeDraftState = {
    body: "",
    encounteredAt: baselineRef.current,
    title: "",
  };
  const [formState, setFormState] = useState<NarrativeDraftState>(emptyState);
  const [draftRestored, setDraftRestored] = useState(false);
  const draftHadContentRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setDraftRestored(false);
    draftHadContentRef.current = false;
    // A data de referência é a do momento em que o rascunho é carregado ou reiniciado. Recalculá-la
    // a cada revalidação da tela (por exemplo ao salvar o cadastro numa janela) faria um formulário
    // vazio parecer um rascunho, e a trava de rascunho abriria sem texto nenhum.
    baselineRef.current = props.defaultEncounteredAt;
    const empty = { ...emptyState, encounteredAt: props.defaultEncounteredAt };

    if (props.resetDraft) {
      clearEncryptedDraft(storageKey);
      setFormState(empty);
      setDraftRestored(true);
      return;
    }

    async function restoreDraft() {
      const restored =
        (await loadEncryptedDraft<NarrativeDraftState>(storageKey)) ??
        (await migratePlainSessionDraft<NarrativeDraftState>(storageKey));

      if (!cancelled) {
        setFormState(restored ? { ...empty, ...restored } : empty);
        setDraftRestored(true);
      }
    }

    void restoreDraft();
    return () => {
      cancelled = true;
    };
  }, [props.resetDraft, storageKey]);

  const hasUnsavedChanges =
    formState.body.trim().length > 0 ||
    formState.encounteredAt !== baselineRef.current ||
    formState.title.trim().length > 0;

  // Persist only after the async restore settles, and clear only when the
  // user actively emptied fields that had content. Clearing on the initial
  // empty state would delete the stored draft before it could be restored.
  useEffect(() => {
    if (!draftRestored) {
      return;
    }

    if (hasUnsavedChanges) {
      draftHadContentRef.current = true;
      void persistEncryptedDraft(storageKey, formState);
      return;
    }

    if (draftHadContentRef.current) {
      draftHadContentRef.current = false;
      clearEncryptedDraft(storageKey);
    }
  }, [draftRestored, formState, hasUnsavedChanges, storageKey]);

  useBeforeUnloadWarning(hasUnsavedChanges);
  useReportLiveDraft(hasUnsavedChanges);

  useEffect(() => {
    previewStore.patch({
      encounteredAt: formState.encounteredAt,
      parts: narrativePreviewParts(formState, { body: t("soapForm.narrativeSection"), title: t("soapForm.noteTitle") }),
    });
  }, [formState, t]);

  return (
    <FormFrame
      actions={
        <>
          <button
            className="flex h-10 items-center gap-2 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={props.onAttach}
            type="button"
          >
            <Icon className="size-5" name="clip" />
            {t("soapForm.attach")}
          </button>
          <PreviewButton />
          <button
            className="ml-auto flex h-10 items-center gap-2 rounded bg-term-accent px-6 font-medium text-term-accent-ink hover:brightness-110"
            title={t("soapForm.saveShortcut")}
            type="submit"
          >
            {t("soapForm.saveNarrative")}
            <Icon className="size-4" name="enter" />
          </button>
        </>
      }
      draftActive={hasUnsavedChanges}
      tabs={props.tabs}
    >
      <input name="noteType" type="hidden" value="narrative" />
      <input name="attachmentDraftKey" type="hidden" value={props.attachmentDraftKey} />
      <label className="block max-w-xs">
        <span className="field-label">Data e hora do atendimento</span>
        <input
          name="encounteredAt"
          required
          type="datetime-local"
          value={formState.encounteredAt}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setFormState((current) => ({ ...current, encounteredAt: value }));
          }}
        />
      </label>
      <label className="block">
        <span className="field-label">Título</span>
        <input
          name="title"
          placeholder="Título opcional da nota"
          value={formState.title}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setFormState((current) => ({ ...current, title: value }));
          }}
        />
      </label>
      <NoteSection
        name="body"
        num="01 / N"
        onChange={(value) => setFormState((current) => ({ ...current, body: value }))}
        placeholder="Texto livre do atendimento…"
        required
        title={t("soapForm.narrativeSection")}
        value={formState.body}
      />
    </FormFrame>
  );
}

export async function loader({
  params,
  request,
}: {
  params: { patientId?: string };
  request: Request;
}) {
  const auth = await requireUserSession(request);

  const patientId = Number(params.patientId);
  const url = new URL(request.url);
  const appointmentId = parseOptionalPositiveInt(url.searchParams.get("appointmentId"));
  const [
    patientPersonalDataPrivacy,
    docsIntegration,
    docsWebhookSuggestions,
    patient,
    timeZone,
  ] = await Promise.all([
    getPatientPersonalDataPrivacy(request),
    getDocsIntegrationSettings(auth.user.id),
    listPendingDocsWebhookSuggestions({
      patientId,
      userId: auth.user.id,
    }),
    prisma.patient.findUnique({
      where: { id: patientId },
      include: {
        contacts: true,
        identifier: true,
        mergedInto: {
          select: {
            id: true,
            name: true,
          },
        },
        telecom: true,
      },
    }),
    getUiTimeZone(),
  ]);

  if (!patient) {
    throw new Response("Patient not found", { status: 404 });
  }

  const [notesState, linkedAppointment] = await Promise.all([
    loadRecoverableNotes(patient.id),
    appointmentId
      ? prisma.appointment.findFirst({
          where: {
            id: appointmentId,
            patientId: patient.id,
          },
          select: {
            appointmentType: true,
            end: true,
            id: true,
            start: true,
            status: true,
          },
        })
      : null,
  ]);

  return {
    blurPatientPersonalData: patientPersonalDataPrivacy.shouldBlur,
    contextError: notesState.contextError,
    defaultEncounteredAt: toDateTimeLocalValue(linkedAppointment?.start ?? new Date(), timeZone),
    docsIntegration: {
      ...docsIntegration,
      origin: getDocsAppOrigin(),
    },
    docsWebhookSuggestions,
    linkedAppointment,
    patient,
    previousNotes: notesState.previousNotes,
    soapNoteCount: notesState.soapNoteCount,
    timeZone,
  };
}

async function loadRecoverableNotes(patientId: number) {
  try {
    const compositions = await getPatientClinicalCompositions(patientId);
    const previousNotes: PreviousNote[] = compositions
      .map((note) => ({
        author: note.author,
        encounteredAt: note.encounteredAt,
        id: note.id,
        kind: note.kind,
        sections: note.sections,
        title: note.title,
      }))
      .sort((left, right) => right.encounteredAt.getTime() - left.encounteredAt.getTime());

    return {
      contextError: null as string | null,
      previousNotes,
      soapNoteCount: compositions.filter((note) => note.kind === "soap").length,
    };
  } catch (error) {
    return {
      contextError:
        error instanceof Error
          ? `Não foi possível carregar o histórico: ${error.message}`
          : "Não foi possível carregar o histórico.",
      previousNotes: [] as PreviousNote[],
      soapNoteCount: 0,
    };
  }
}

export function shouldRevalidate({
  defaultShouldRevalidate,
  formAction,
}: {
  defaultShouldRevalidate: boolean;
  formAction?: string;
}) {
  if (formAction?.includes("/soap-plugins/")) {
    return false;
  }

  if (formAction?.includes("/docs")) {
    return false;
  }

  return defaultShouldRevalidate;
}

export async function action({
  params,
  request,
}: {
  params: { patientId?: string };
  request: Request;
}) {
  const auth = await requireUserSession(request);
  const formData = await request.formData();
  const noteType = String(formData.get("noteType") ?? "soap");
  const appointmentId = parseOptionalPositiveInt(formData.get("appointmentId"));
  const [patient, timeZone] = await Promise.all([
    prisma.patient.findUnique({
      where: { id: Number(params.patientId) },
      select: {
        active: true,
        mergedInto: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    }),
    getUiTimeZone(),
  ]);

  if (!patient) {
    throw new Response("Patient not found", { status: 404 });
  }

  if (!patient.active && patient.mergedInto) {
    return {
      error: `This patient was merged into ${patient.mergedInto.name}. Use the surviving record instead.`,
    };
  }

  try {
    if (noteType === "narrative") {
      const input = parseNarrativeForm(formData, timeZone);
      await createNarrativeComposition({
        attachmentDraftKey: String(formData.get("attachmentDraftKey") ?? ""),
        authorUserId: auth.user.id,
        encounteredAt: input.encounteredAt,
        patientId: Number(params.patientId),
        sections: [
          {
            text: input.body,
            title: input.title?.trim() || "Narrative",
          },
        ],
        title: input.title,
      });
    } else {
      const input = parseSoapForm(formData, timeZone);
      const patientId = Number(params.patientId);
      const saved = await prisma.$transaction(async (tx) => {
        const note = await createSoapComposition(
          {
            ...input,
            appointmentId,
            attachmentDraftKey: String(formData.get("attachmentDraftKey") ?? ""),
            authorUserId: auth.user.id,
            patientId,
          },
          tx,
        );
        await consumePendingDocsWebhookSuggestions(
          {
            patientId,
            userId: auth.user.id,
          },
          tx,
        );
        return note;
      });
      if (saved) {
        scheduleEnrichment(saved.id); // after the commit: it can neither delay nor undo the save
      }
    }

    throw redirect(
      `/patients/${params.patientId}/soap?saved=${noteType}${
        noteType === "soap" && appointmentId ? `&appointmentId=${appointmentId}` : ""
      }`,
    );
  } catch (error) {
    if (error instanceof Response) {
      throw error;
    }

    if (error instanceof ZodError) {
      return {
        error:
          error.issues[0]?.message ??
          (noteType === "narrative" ? "Invalid narrative note." : "Invalid SOAP note."),
      };
    }

    return {
      error: error instanceof Error ? error.message : "Could not save the note.",
    };
  }
}

/** Rota de tela cheia: o shell não a envolve no contêiner das páginas comuns. */
export const handle = { workspace: true };

export default function SoapRoute() {
  const {
    blurPatientPersonalData,
    contextError,
    defaultEncounteredAt,
    docsIntegration,
    docsWebhookSuggestions,
    linkedAppointment,
    patient,
    previousNotes,
    soapNoteCount,
    timeZone,
  } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const patientAge = formatPatientAge(patient.birthDate, { timeZone });
  const savedType = searchParams.get("saved");
  const sensitiveClassName = blurPatientPersonalData ? "privacy-blur" : undefined;

  const [noteType, setNoteType] = useState<"soap" | "narrative">(
    savedType === "narrative" ? "narrative" : "soap",
  );

  const [pluginsTab, setPluginsTab] = useState<PluginsTab>("history");
  const [panelOpen, setPanelOpen] = useState(false);
  const { t } = useTranslation();
  const { cancelPendingOpen, consumePendingOpen } = useDraftGuard();
  useCurrentPatientRecord(patient.id);

  const patientLabel = [patient.name, patientAge].filter(Boolean).join(" · ");
  useEffect(() => {
    previewStore.patch({ patientLabel });
  }, [patientLabel]);

  // Ao sair do paciente a pré-visualização esvazia; mudar só o rótulo (nome ou idade editados
  // numa janela) não pode apagar o texto que o formulário já publicou.
  useEffect(() => () => previewStore.clear(), [patient.id]);

  const draftStorageKey = linkedAppointment
    ? `${patientDraftPrefix(patient.id)}appointment:${linkedAppointment.id}:draft:soap`
    : `${patientDraftPrefix(patient.id)}draft:soap`;
  const narrativeDraftStorageKey = `${patientDraftPrefix(patient.id)}draft:narrative`;
  const activeDraftStorageKey = noteType === "soap" ? draftStorageKey : narrativeDraftStorageKey;

  useEffect(() => {
    if (!savedType) {
      return;
    }

    const savedAppointmentId = parseOptionalPositiveInt(searchParams.get("appointmentId"));

    if (savedType === "soap") {
      clearEncryptedDraft(`${patientDraftPrefix(patient.id)}draft:soap`);
      if (savedAppointmentId) {
        clearEncryptedDraft(`${patientDraftPrefix(patient.id)}appointment:${savedAppointmentId}:draft:soap`);
      }
    }

    if (savedType === "narrative") {
      clearEncryptedDraft(`${patientDraftPrefix(patient.id)}draft:narrative`);
    }

    // "Salvar e abrir" (trava de rascunho): salvo e confirmado, segue para o prontuário escolhido.
    navigate(consumePendingOpen() ?? `/patients/${patient.id}/soap`, { replace: true });
  }, [consumePendingOpen, navigate, patient.id, savedType]);

  useEffect(() => {
    if (actionData?.error) {
      // O salvamento falhou: "Salvar e abrir" não deve abrir o outro prontuário numa próxima tentativa.
      cancelPendingOpen();
      showToast({
        message: `Não foi possível salvar. Seu rascunho foi mantido. ${actionData.error}`,
      });
    }
  }, [actionData?.error, cancelPendingOpen, showToast]);

  useEffect(() => {
    if (contextError) {
      showToast({ message: contextError, tone: "warning" });
    }
  }, [contextError, showToast]);

  function showAttachments() {
    setPluginsTab("plugins");
    setPanelOpen(true);
    window.setTimeout(() => {
      // A seção Anexos vem recolhida: abre antes de rolar até ela.
      document.querySelector("#plugin-attachments details")?.setAttribute("open", "");
      document.getElementById("plugin-attachments")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  }

  const noteTabs = (
    <div role="tablist">
      <FormTab active={noteType === "soap"} onClick={() => setNoteType("soap")}>
        {t("soapForm.soap")}
      </FormTab>
      <FormTab active={noteType === "narrative"} onClick={() => setNoteType("narrative")}>
        {t("soapForm.narrative")}
      </FormTab>
    </div>
  );

  const pluginsContent = (
    <>
      <div id="plugin-attachments">
        <PluginBoundary label="Anexos">
          <AttachmentsCard
            appointmentId={linkedAppointment?.id ?? null}
            draftStorageKey={activeDraftStorageKey}
            noteType={noteType}
            patientId={patient.id}
          />
        </PluginBoundary>
      </div>
      {soapPlugins.map((plugin) => (
        <PluginBoundary key={plugin.id} label={plugin.label}>
          <plugin.Card
            draftStorageKey={draftStorageKey}
            patient={patient}
            patientId={patient.id}
            soapNoteCount={soapNoteCount}
            timeZone={timeZone}
          />
        </PluginBoundary>
      ))}
    </>
  );

  const editorPanel = patient.active ? (
    noteType === "soap" ? (
      <SoapNoteForm
        attachmentDraftKey={draftStorageKey}
        defaultEncounteredAt={defaultEncounteredAt}
        docsIntegration={docsIntegration}
        initialDocsSuggestions={docsWebhookSuggestions}
        linkedAppointment={linkedAppointment}
        onAttach={showAttachments}
        patientBirthDate={patient.birthDate}
        patientId={patient.id}
        resetDraft={savedType === "soap"}
        tabs={noteTabs}
        timeZone={timeZone}
      />
    ) : (
      <NarrativeNoteForm
        attachmentDraftKey={narrativeDraftStorageKey}
        defaultEncounteredAt={defaultEncounteredAt}
        onAttach={showAttachments}
        patientId={patient.id}
        resetDraft={savedType === "narrative"}
        tabs={noteTabs}
      />
    )
  ) : (
    <section className="space-y-4 border-r border-term-line px-8 py-6 max-lg:border-r-0 max-md:px-4">
      {patient.mergedInto ? (
        <p className="rounded border border-term-line px-4 py-2 text-sm">
          Este cadastro foi unido a{" "}
          <Link className="font-semibold underline" to={`/patients/${patient.mergedInto.id}/soap`}>
            {patient.mergedInto.name}
          </Link>
          . Os registros antigos continuam visíveis aqui, mas novos registros devem ser feitos no cadastro
          que permaneceu.
        </p>
      ) : (
        <p className="rounded border border-term-line px-4 py-2 text-sm">Este cadastro está inativo.</p>
      )}
    </section>
  );

  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
      <PatientBar
        age={patientAge}
        encounterDay={formatEncounterDay(defaultEncounteredAt)}
        gender={patient.gender}
        isDraftRegistration={patient.isDraft}
        patientId={patient.id}
        patientName={patient.name}
        sensitiveClassName={sensitiveClassName}
      />
      <SplitLayout
        left={editorPanel}
        right={
          <PluginsPanel
            history={<HistoryPanel key={patient.id} notes={previousNotes} patientId={patient.id} timeZone={timeZone} />}
            onClose={() => setPanelOpen(false)}
            onTabChange={setPluginsTab}
            open={panelOpen}
            plugins={pluginsContent}
            tab={pluginsTab}
          />
        }
      />
      <button
        className="fixed bottom-16 right-4 z-20 flex h-12 items-center gap-2 rounded border border-term-line bg-term-panel px-4 shadow-2xl shadow-black/40 lg:hidden"
        onClick={() => setPanelOpen(true)}
        type="button"
      >
        {t("soapForm.openPanel")}
      </button>
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const { showToast } = useToast();
  const message = getErrorMessage(error);

  useEffect(() => {
    showToast({
      message: `A tela de registro encontrou uma falha, mas rascunhos digitados continuam salvos neste navegador. ${message}`,
    });
  }, [message, showToast]);

  return (
    <div className="mx-auto w-full max-w-[1536px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <section className="panel space-y-4 p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.28em] text-[color:var(--muted)]">
          Clinical registration
        </p>
        <h2 className="text-2xl font-semibold">Não foi possível renderizar esta tela.</h2>
        <p className="max-w-3xl text-sm text-[color:var(--muted)]">
          Os campos de atendimento são salvos continuamente em rascunho local
          criptografado. Recarregue a página do paciente para restaurar o texto digitado.
        </p>
        <p className="rounded border border-term-danger/40 px-4 py-2 text-sm text-term-danger">
          {message}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            className="button-primary"
            type="button"
            onClick={() => window.location.reload()}
          >
            Recarregar tela
          </button>
          <Link className="button-secondary" to="/">
            Voltar ao início
          </Link>
        </div>
      </section>
    </div>
  );
}
