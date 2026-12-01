/**
 * Logo do app: a pena. Mesmo desenho do ícone `feather` do kit (`docs/design/kit.js`).
 *
 * - `color` (padrão): nas cores do app, corpo no acento e haste na cor do texto.
 * - `mono`: preto e branco, só `currentColor`. Serve onde a cor não se aplica (impressão, PDF,
 *   fundo claro) e herda a cor do texto ao redor.
 */
export function Logo({ className, variant = "color" }: { className?: string; variant?: "color" | "mono" }) {
  const mono = variant === "mono";

  return (
    <svg
      aria-hidden="true"
      className={`inline-block shrink-0 ${className ?? ""}`.trim()}
      data-logo={variant}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 24 24"
    >
      <path
        className={mono ? undefined : "fill-term-accent stroke-term-accent"}
        d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"
        fill={mono ? "currentColor" : undefined}
        stroke={mono ? "currentColor" : undefined}
      />
      <path
        className={mono ? undefined : "stroke-term-ink"}
        d="M16 8 2 22M17.5 15H9"
        stroke={mono ? "currentColor" : undefined}
      />
    </svg>
  );
}
