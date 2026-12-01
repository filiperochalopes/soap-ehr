import type { Config } from "tailwindcss";
import forms from "@tailwindcss/forms";

/**
 * Tema v0.3: terminal escuro, só tema escuro, grade de 8 pontos.
 *
 * A escala de espaçamento é a PADRÃO do Tailwind (1 passo = 4px) para não deformar as páginas
 * antigas. A grade de 8 pontos é imposta no código novo por convenção e por teste
 * (`app/lib/design/grid.test.ts`): só passos pares (2 = 8px, 4 = 16px, 6 = 24px...), com o
 * passo 1 (4px) reservado a ícones e ajuste fino. Tamanhos de fonte têm altura de linha em
 * múltiplos de 8.
 */
export default {
  content: ["./app/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        term: {
          bg: "#2c2f27",
          panel: "#33362d",
          raised: "#3b3f33",
          line: "#4b4f43",
          ink: "#ecebe3",
          muted: "#b5b4a8",
          faint: "#86887a",
          accent: { DEFAULT: "#a8c47e", ink: "#1d2414" },
          warn: "#e0a344",
          danger: "#d9725a",
        },
      },
      fontFamily: {
        sans: ['"Helvetica Neue"', "Helvetica", "Arial", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      fontSize: {
        xs: ["12px", "16px"],
        sm: ["14px", "24px"],
        base: ["16px", "24px"],
        lg: ["18px", "24px"],
        xl: ["20px", "32px"],
        "2xl": ["24px", "32px"],
      },
    },
  },
  plugins: [forms],
} satisfies Config;
