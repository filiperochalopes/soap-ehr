/**
 * Filtro do histórico do paciente: [S] [O] [A] [P] [+].
 *
 * Cada letra liga ou desliga uma seção das notas SOAP; `+` liga ou desliga as notas narrativas.
 * Todas ficam ligadas por padrão. Puro e sem dependência de servidor, para rodar no navegador e
 * nos testes. As seções SOAP são reconhecidas pelo `nodeId` do modelo (`at0001`..`at0004`), não
 * pelo título, que é texto livre do registro.
 */

export type SoapLetter = "S" | "O" | "A" | "P";
export type HistoryToggle = SoapLetter | "narrative";
export type HistoryFilter = Record<HistoryToggle, boolean>;

export type HistoryNote = {
  id: string;
  kind: "narrative" | "soap";
  sections: Array<{ nodeId: string; text: string; title: string }>;
};

export const ALL_SECTIONS_ON: HistoryFilter = { S: true, O: true, A: true, P: true, narrative: true };

// Mesmos ids de SOAP_NODE_IDS (app/lib/ehr/templates/soap.ts), repetidos aqui porque aquele módulo
// é de servidor.
const LETTER_BY_NODE: Record<string, SoapLetter> = {
  at0001: "S",
  at0002: "O",
  at0003: "A",
  at0004: "P",
};

export function soapLetter(nodeId: string | null | undefined): SoapLetter | null {
  // `hasOwn` e não `??`: "constructor" ou "__proto__" não podem passar por uma letra.
  return nodeId != null && Object.hasOwn(LETTER_BY_NODE, nodeId) ? LETTER_BY_NODE[nodeId] : null;
}

export function toggleSection(filter: HistoryFilter, key: HistoryToggle): HistoryFilter {
  return { ...filter, [key]: !filter[key] };
}

/** Notas que sobram no filtro, na mesma ordem. Uma nota SOAP sem nenhuma seção escolhida (ou só com texto em branco) sai. */
export function filterHistory<T extends HistoryNote>(notes: T[], filter: HistoryFilter): T[] {
  const result: T[] = [];

  for (const note of notes) {
    if (note.kind === "narrative") {
      if (filter.narrative) {
        result.push(note);
      }
      continue;
    }

    const sections = note.sections.filter((section) => {
      const letter = soapLetter(section.nodeId);
      return letter !== null && filter[letter] && section.text.trim().length > 0;
    });
    if (sections.length > 0) {
      result.push(sections.length === note.sections.length ? note : { ...note, sections });
    }
  }

  return result;
}

/**
 * The filtered history, plus the one section a selected measurement came from when the filter hides it. The filter itself
 * does not change, so closing the measurement brings back exactly what was there.
 */
export function revealSection<T extends HistoryNote>(notes: T[], filter: HistoryFilter, target: { nodeId: string; noteId: string } | null): T[] {
  return notes.flatMap((note) => {
    const [visible] = filterHistory([note], filter);
    if (!target || note.id !== target.noteId || visible?.sections.some((section) => section.nodeId === target.nodeId)) {
      return visible ? [visible] : [];
    }
    return [{ ...note, sections: note.sections.filter((section) => section.nodeId === target.nodeId || visible?.sections.includes(section)) }];
  });
}
