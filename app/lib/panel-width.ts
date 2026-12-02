/**
 * Largura da coluna PLUGINS (a divisória arrastável entre o formulário e a coluna da direita).
 * Só as regras: limites, grade de 8 pontos e o que o ponteiro e o teclado fazem com a largura.
 */
export const PANEL_DEFAULT_WIDTH = 456;
export const PANEL_MIN_WIDTH = 320;
export const PANEL_MAX_WIDTH = 720;
/** O formulário nunca fica mais estreito que isto, mesmo com a coluna alargada. */
export const PANEL_MIN_FORM_WIDTH = 480;

const GRID = 8;
const SHIFT_STEP = 32;

/** Mantém a largura na grade de 8 pontos, dentro dos limites e deixando espaço ao formulário. */
export function clampPanelWidth(width: number, containerWidth: number): number {
  if (!Number.isFinite(width)) {
    return PANEL_DEFAULT_WIDTH;
  }

  const max = Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, containerWidth - PANEL_MIN_FORM_WIDTH));
  const snapped = Math.round(width / GRID) * GRID;

  return Math.min(max, Math.max(PANEL_MIN_WIDTH, snapped));
}

/** A coluna vai da posição do ponteiro até a borda direita da área. */
export function pointerPanelWidth(args: { containerRight: number; pointerX: number }, containerWidth: number): number {
  return clampPanelWidth(args.containerRight - args.pointerX, containerWidth);
}

/** ← alarga, → estreita (8 pontos; 32 com Shift); Home/End vão aos extremos. Outra tecla: null. */
export function keyboardPanelWidth(
  event: { key: string; shiftKey: boolean },
  current: number,
  containerWidth: number,
): number | null {
  const step = event.shiftKey ? SHIFT_STEP : GRID;

  switch (event.key) {
    case "ArrowLeft":
      return clampPanelWidth(current + step, containerWidth);
    case "ArrowRight":
      return clampPanelWidth(current - step, containerWidth);
    case "Home":
      return clampPanelWidth(PANEL_MAX_WIDTH, containerWidth);
    case "End":
      return PANEL_MIN_WIDTH;
    default:
      return null;
  }
}

/** Lê a largura guardada; qualquer coisa que não seja um número simples dentro dos limites é ignorada. */
export function parseStoredPanelWidth(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) {
    return null;
  }

  const width = Number(raw);
  return width >= PANEL_MIN_WIDTH && width <= PANEL_MAX_WIDTH ? width : null;
}
