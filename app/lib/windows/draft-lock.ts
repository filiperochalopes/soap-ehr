/**
 * Trava de rascunho (decisão D3.9): com texto não salvo, abrir o prontuário de OUTRO paciente pede
 * antes "Salvar e abrir" ou "Continuar escrevendo". Não existe "descartar": o rascunho só some com
 * um salvamento confirmado (AGENTS.md). Sem rascunho, ou para o mesmo paciente, abre direto.
 */
export type OpenDecision = "lock" | "open";

export function decideOpenPatient(args: {
  currentPatientId: number | null;
  /** Há texto sendo escrito agora, no formulário que está na tela. */
  liveDraft: boolean;
  /** Há rascunho guardado do paciente atual (qualquer aba ou consulta). */
  storedDraft: boolean;
  targetPatientId: number;
}): OpenDecision {
  if (args.currentPatientId === null || args.currentPatientId === args.targetPatientId) {
    return "open";
  }

  return args.liveDraft || args.storedDraft ? "lock" : "open";
}

/** Caminho do prontuário, com a consulta quando o atendimento parte da agenda. */
export function patientRecordPath(patientId: number, appointmentId?: number | null): string {
  return appointmentId ? `/patients/${patientId}/soap?appointmentId=${appointmentId}` : `/patients/${patientId}/soap`;
}
