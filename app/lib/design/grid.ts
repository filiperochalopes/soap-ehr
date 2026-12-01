/**
 * Grade de 8 pontos (v0.3): verificação do código novo de interface.
 *
 * O Tailwind do projeto usa a escala padrão (1 passo = 4px, para não deformar as páginas antigas).
 * No código NOVO, valem estes passos de espaçamento:
 *   - pares (2 = 8px, 4 = 16px, 6 = 24px...), que são os múltiplos de 8;
 *   - 0, e 1 (4px) como meio-passo para ajuste fino;
 *   - `size-*` é livre (ícones: `size-5` = 20px).
 * Valores arbitrários em px (`h-[18px]`) precisam ser múltiplos de 8 ou 4px.
 */

/** Utilitários de espaçamento e dimensão em que o passo deve cair na grade. */
const SPACING_PREFIXES = [
  "p", "px", "py", "pt", "pr", "pb", "pl", "ps", "pe",
  "m", "mx", "my", "mt", "mr", "mb", "ml", "ms", "me",
  "gap", "gap-x", "gap-y", "space-x", "space-y",
  "inset", "inset-x", "inset-y", "top", "right", "bottom", "left",
  "w", "h", "min-w", "min-h", "max-w", "max-h", "basis",
];

const PREFIX_ALTERNATION = SPACING_PREFIXES.map((prefix) => prefix.replace("-", "\\-")).join("|");
// (início ou separador)(variantes como `md:` `hover:`)(-)(prefixo)-(valor)
const STEP_CLASS = new RegExp(
  `(?<![\\w\\[/-])((?:[a-z0-9-]+:)*)(-?)(${PREFIX_ALTERNATION})-(\\d+(?:\\.\\d+)?)(?![\\w.%/-])`,
  "g",
);
const ARBITRARY_PX = new RegExp(
  `(?<![\\w\\[/-])(?:[a-z0-9-]+:)*-?(?:${PREFIX_ALTERNATION}|size)-\\[(-?\\d+(?:\\.\\d+)?)px\\]`,
  "g",
);

function isOnGrid(step: number) {
  return step === 0 || step === 1 || step % 2 === 0;
}

function isOnGridPx(px: number) {
  return px === 0 || px === 4 || px % 8 === 0;
}

/** Classes de espaçamento do `source` que ficam fora da grade (sem repetição, na ordem em que aparecem). */
export function findOffGridClasses(source: string): string[] {
  const found: string[] = [];
  const add = (value: string) => {
    if (!found.includes(value)) {
      found.push(value);
    }
  };

  for (const match of source.matchAll(STEP_CLASS)) {
    if (!isOnGrid(Number(match[4]))) {
      add(`${match[1]}${match[2]}${match[3]}-${match[4]}`);
    }
  }
  for (const match of source.matchAll(ARBITRARY_PX)) {
    if (!isOnGridPx(Number(match[1]))) {
      add(match[0]);
    }
  }

  return found;
}
