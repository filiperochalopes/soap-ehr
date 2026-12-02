/**
 * Pré-visualização do atendimento: o que o formulário mostra à janela somente leitura. O formulário
 * publica o texto que está sendo escrito; a janela só lê. Nada aqui vai ao servidor.
 */

export type PreviewPart = { num: string; text: string; title: string };

export type PreviewSnapshot = {
  encounteredAt: string;
  kind: "narrative" | "soap";
  parts: PreviewPart[];
  patientLabel: string;
};

const SOAP_SECTIONS = [
  { key: "subjective", num: "01 / S" },
  { key: "objective", num: "02 / O" },
  { key: "assessment", num: "03 / A" },
  { key: "plan", num: "04 / P" },
] as const;

/** As seções do SOAP que têm texto, na ordem S, O, A, P; o texto sem os espaços das pontas. */
export function soapPreviewParts(
  values: Record<(typeof SOAP_SECTIONS)[number]["key"], string>,
  titles: Record<(typeof SOAP_SECTIONS)[number]["key"], string>,
): PreviewPart[] {
  return SOAP_SECTIONS.flatMap(({ key, num }) => {
    const text = values[key].trim();
    return text ? [{ num, text, title: titles[key] }] : [];
  });
}

/** O título (opcional) e o texto da nota narrativa; sem texto nenhum, nada. */
export function narrativePreviewParts(
  values: { body: string; title: string },
  titles: { body: string; title: string },
): PreviewPart[] {
  const title = values.title.trim();
  const body = values.body.trim();

  return [
    ...(title ? [{ num: "00 / T", text: title, title: titles.title }] : []),
    ...(body ? [{ num: "01 / N", text: body, title: titles.body }] : []),
  ];
}

function samePatch(current: PreviewSnapshot | null, patch: Partial<PreviewSnapshot>) {
  return JSON.stringify({ ...current, ...patch }) === JSON.stringify(current);
}

/**
 * Armazém mínimo (o contrato do `useSyncExternalStore`): só quem lê a pré-visualização é avisado, e
 * publicar o mesmo conteúdo de novo não avisa ninguém, então digitar não renderiza a casca inteira.
 */
export function createPreviewStore() {
  let snapshot: PreviewSnapshot | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  return {
    clear() {
      if (snapshot !== null) {
        snapshot = null;
        notify();
      }
    },
    get: () => snapshot,
    patch(patch: Partial<PreviewSnapshot>) {
      if (samePatch(snapshot, patch)) {
        return;
      }

      snapshot = { encounteredAt: "", kind: "soap", parts: [], patientLabel: "", ...snapshot, ...patch };
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const previewStore = createPreviewStore();
