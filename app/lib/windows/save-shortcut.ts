/**
 * Atalho ⌘↵ / Ctrl+↵ para salvar o atendimento. Só a decisão, sem React: o formulário a usa no
 * `keydown` do documento.
 */
type KeyLike = {
  altKey: boolean;
  ctrlKey: boolean;
  isComposing: boolean;
  key: string;
  metaKey: boolean;
  repeat: boolean;
  shiftKey: boolean;
};

export function isSaveShortcut(event: KeyLike): boolean {
  return (
    event.key === "Enter" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    // segurar as teclas não salva de novo; o Enter que confirma uma composição (acento, CJK) não é um envio
    !event.repeat &&
    !event.isComposing
  );
}

/**
 * Quem digita numa janela flutuante (detalhes, agenda) ou numa confirmação está fazendo outra coisa:
 * o atalho não salva o atendimento que ficou por trás.
 */
export function canSaveFrom(target: { closest?: (selector: string) => unknown } | null): boolean {
  return !target?.closest?.("[role=dialog], [role=alertdialog]");
}
