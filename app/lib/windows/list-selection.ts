/**
 * Linha selecionada numa lista navegada por teclado (↑ ↓). Não dá a volta nas pontas, e uma
 * seleção que ficou além do fim (a lista encolheu) volta para dentro do intervalo.
 */
export function moveSelection(current: number, key: string, count: number): number {
  if (count <= 0) {
    return 0;
  }

  const last = count - 1;
  const inRange = Math.min(Math.max(current, 0), last);

  if (key === "ArrowDown") {
    return Math.min(inRange + 1, last);
  }

  if (key === "ArrowUp") {
    return Math.max(inRange - 1, 0);
  }

  return inRange;
}
