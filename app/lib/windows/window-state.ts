/**
 * Estado das janelas flutuantes (busca, detalhes, agenda, pré-visualização).
 *
 * Puro e sem React, para testar e rodar no navegador. A lista está em ordem de empilhamento: a
 * última é a da frente. Janelas só existem no navegador; nada disso toca o rascunho clínico.
 */

export type WindowEntry = {
  id: string;
  x: number;
  y: number;
};

export type Point = { x: number; y: number };
export type Size = { height: number; width: number };
/** Região da tela onde as janelas podem ficar (entre o cabeçalho e o rodapé). */
export type Area = { height: number; left: number; top: number; width: number };

/** Id da janela "Pré-visualizar atendimento". */
export const PREVIEW_WINDOW_ID = "preview";

/** Id da janela "Agenda". */
export const AGENDA_WINDOW_ID = "agenda";

/** Id da janela "Buscar paciente" (a única aberta por atalho de teclado). */
export const SEARCH_WINDOW_ID = "search";

const PATIENT_WINDOW_PREFIX = "patient:";

/** Id da janela de detalhes de um paciente; cada paciente tem a sua. */
export function patientWindowId(patientId: number): string {
  return `${PATIENT_WINDOW_PREFIX}${patientId}`;
}

/** O paciente de uma janela de detalhes, ou `null` se o id não é de uma. */
export function parsePatientWindowId(windowId: string): number | null {
  const digits = windowId.startsWith(PATIENT_WINDOW_PREFIX) ? windowId.slice(PATIENT_WINDOW_PREFIX.length) : "";
  const patientId = /^\d+$/.test(digits) ? Number(digits) : 0;

  return Number.isSafeInteger(patientId) && patientId > 0 ? patientId : null;
}

/** Deslocamento de cada janela nova em relação à anterior, em múltiplos da grade de 8 pontos. */
export const CASCADE_STEP = 32;

/** Posição inicial de uma janela que não pede uma. */
const FIRST_POSITION: Point = { x: 96, y: 96 };

/** Abre a janela na frente. Se já está aberta, só a traz para a frente, sem mexer onde o usuário a deixou. */
export function openWindow(windows: WindowEntry[], id: string, at: Point | undefined): WindowEntry[] {
  if (windows.some((entry) => entry.id === id)) {
    return focusWindow(windows, id);
  }

  const last = windows[windows.length - 1];
  const position =
    at ?? (last ? { x: last.x + CASCADE_STEP, y: last.y + CASCADE_STEP } : FIRST_POSITION);

  return [...windows, { id, x: position.x, y: position.y }];
}

export function focusWindow(windows: WindowEntry[], id: string): WindowEntry[] {
  const index = windows.findIndex((entry) => entry.id === id);
  if (index === -1 || index === windows.length - 1) {
    return windows;
  }

  return [...windows.slice(0, index), ...windows.slice(index + 1), windows[index]];
}

export function closeWindow(windows: WindowEntry[], id: string): WindowEntry[] {
  return windows.filter((entry) => entry.id !== id);
}

/** Esc: fecha só a janela da frente. */
export function closeTopWindow(windows: WindowEntry[]): WindowEntry[] {
  return windows.slice(0, -1);
}

/** Mantém a janela inteira dentro da área; se ela é maior que a área, fica no canto superior esquerdo. */
export function clampPosition(position: Point, size: Size, area: Area): Point {
  const maxX = Math.max(area.left, area.left + area.width - size.width);
  const maxY = Math.max(area.top, area.top + area.height - size.height);

  return {
    x: Math.min(Math.max(position.x, area.left), maxX),
    y: Math.min(Math.max(position.y, area.top), maxY),
  };
}

/** Move (dentro da área) e traz para a frente. */
export function moveWindow(
  windows: WindowEntry[],
  id: string,
  to: Point,
  size: Size,
  area: Area,
): WindowEntry[] {
  if (!windows.some((entry) => entry.id === id)) {
    return windows;
  }

  const { x, y } = clampPosition(to, size, area);
  return focusWindow(
    windows.map((entry) => (entry.id === id ? { ...entry, x, y } : entry)),
    id,
  );
}
