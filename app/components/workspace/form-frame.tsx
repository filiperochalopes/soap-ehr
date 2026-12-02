import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Form, useNavigation } from "react-router";

import { ENCOUNTER_FORM_ID } from "~/components/windows/draft-guard";
import { canSaveFrom, isSaveShortcut } from "~/lib/windows/save-shortcut";
import { cn } from "~/lib/utils";

/**
 * Quadro do formulário de atendimento: abas SOAP / Narrativa com o estado do rascunho, a área de
 * campos (rola) e a barra de ações fixa embaixo. A barra é o slot `plugin-actions`: é onde os
 * plugins vão pôr ações (Anexar, Documentos...). O `<Form>` envolve tudo, então o botão de salvar
 * da barra envia os campos.
 */
export function FormFrame(props: {
  actions: ReactNode;
  children: ReactNode;
  draftActive: boolean;
  tabs: ReactNode;
}) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const sending = useRef(false);
  sending.current = navigation.state !== "idle";

  // ⌘↵ / Ctrl+↵ salva o atendimento, com a mesma validação do botão e sem enviar duas vezes.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event) || event.defaultPrevented || !canSaveFrom(event.target as Element | null)) {
        return;
      }

      event.preventDefault();
      const form = document.getElementById(ENCOUNTER_FORM_ID);
      if (!sending.current && form instanceof HTMLFormElement && form.reportValidity()) {
        form.requestSubmit();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <section className="flex min-h-0 flex-col border-r border-term-line max-lg:border-r-0">
      <div className="mx-8 mt-4 flex items-end border-b border-term-line max-md:mx-4">
        {props.tabs}
        <span
          className="ml-auto flex h-12 items-center gap-2 font-mono text-xs text-term-muted"
          role="status"
        >
          <span className={cn("size-2 rounded-full", props.draftActive ? "bg-term-accent" : "bg-term-faint")} />
          {props.draftActive ? t("soapForm.draftSaved") : t("soapForm.draftNone")}
        </span>
      </div>
      <Form className="flex min-h-0 flex-1 flex-col" id={ENCOUNTER_FORM_ID} method="post">
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-8 pb-6 pt-4 max-md:px-4">{props.children}</div>
        <div
          className="mx-8 flex flex-wrap items-center gap-2 border-t border-term-line py-2 max-md:mx-4"
          data-slot="plugin-actions"
        >
          {props.actions}
        </div>
      </Form>
    </section>
  );
}

/** Seção numerada de texto corrido (`01 / S  Subjetivo`), com a altura do campo acompanhando o texto. */
export function NoteSection(props: {
  name: string;
  num: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  title: string;
  value: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Ajusta a altura ao conteúdo, inclusive quando o rascunho é restaurado de forma assíncrona.
  useLayoutEffect(() => {
    const field = ref.current;
    if (field) {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    }
  }, [props.value]);

  return (
    <div className="group">
      <div className="flex items-baseline gap-4 border-b border-term-line pb-1 transition group-focus-within:border-term-accent">
        <span className="font-mono text-xs text-term-muted">{props.num}</span>
        <h2 className="text-2xl font-medium">{props.title}</h2>
      </div>
      <textarea
        className="mt-2 block min-h-16 w-full resize-none overflow-hidden rounded-none border-0 bg-transparent p-0 text-lg leading-8 text-term-ink placeholder:text-term-faint focus:border-0 focus:ring-0"
        name={props.name}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        placeholder={props.placeholder}
        ref={ref}
        required={props.required}
        rows={2}
        value={props.value}
      />
    </div>
  );
}

/** Aba do formulário (SOAP / Narrativa): sublinhado no acento quando ativa. */
export function FormTab(props: { active: boolean; children: ReactNode; onClick: () => void }) {
  return (
    <button
      aria-selected={props.active}
      className={cn(
        "-mb-px mr-2 h-12 border-b-2 px-4 text-lg",
        props.active ? "border-term-accent font-medium" : "border-transparent text-term-muted hover:text-term-ink",
      )}
      onClick={props.onClick}
      role="tab"
      type="button"
    >
      {props.children}
    </button>
  );
}
