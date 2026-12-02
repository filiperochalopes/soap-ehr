import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "~/components/ui/icons";
import { useWindows } from "~/components/windows/window-provider";
import type { Area, WindowEntry } from "~/lib/windows/window-state";

/** Altura do cabeçalho e do rodapé da casca: as janelas ficam entre os dois. */
const HEADER = 56;
const FOOTER = 48;
const KEY_STEP = 8;
const MIN_DESKTOP = 768;

function visibleArea(): Area {
  return { height: window.innerHeight - HEADER - FOOTER, left: 0, top: HEADER, width: window.innerWidth };
}

const ARROWS: Record<string, [number, number]> = {
  ArrowDown: [0, KEY_STEP],
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
};

/**
 * Quadro de uma janela flutuante: alça `⋮⋮` para arrastar (ou as setas, de 8 em 8 pixels), título
 * e fechar. Sem fundo escurecido: o que está por trás continua utilizável. No celular ocupa a tela
 * inteira entre o cabeçalho e o rodapé e não se arrasta.
 */
export function WindowFrame(props: {
  children: ReactNode;
  entry: WindowEntry;
  title: string;
  width: number;
}) {
  const { t } = useTranslation();
  const { focus, move, requestClose } = useWindows();
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const { id, x, y } = props.entry;

  function moveTo(nextX: number, nextY: number) {
    const frame = frameRef.current;
    if (frame) {
      move(id, { x: nextX, y: nextY }, { height: frame.offsetHeight, width: frame.offsetWidth }, visibleArea());
    }
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (window.innerWidth < MIN_DESKTOP) {
      return;
    }

    drag.current = { dx: event.clientX - x, dy: event.clientY - y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current) {
      moveTo(event.clientX - drag.current.dx, event.clientY - drag.current.dy);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const arrow = ARROWS[event.key];
    if (arrow) {
      event.preventDefault();
      moveTo(x + arrow[0], y + arrow[1]);
    }
  }

  return (
    <div
      aria-label={props.title}
      className="fixed z-40 flex flex-col overflow-hidden rounded border border-term-line bg-term-panel shadow-2xl shadow-black/40 max-md:inset-x-0 max-md:bottom-12 max-md:top-14 max-md:rounded-none md:left-[var(--wx)] md:top-[var(--wy)] md:max-h-[calc(100vh-104px)] md:w-[var(--ww)] md:max-w-[calc(100vw-16px)]"
      onPointerDownCapture={() => focus(id)}
      ref={frameRef}
      role="dialog"
      style={{ "--ww": `${props.width}px`, "--wx": `${x}px`, "--wy": `${y}px` } as CSSProperties}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-term-line px-2">
        <button
          aria-label={t("windows.move")}
          className="grid size-8 touch-none place-items-center rounded text-term-muted hover:bg-term-raised hover:text-term-ink md:cursor-grab md:active:cursor-grabbing max-md:hidden"
          onKeyDown={onKeyDown}
          onPointerCancel={() => (drag.current = null)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)}
          title={t("windows.move")}
          type="button"
        >
          <Icon className="size-5" name="grip" />
        </button>
        <h2 className="min-w-0 flex-1 truncate font-mono text-sm uppercase tracking-widest max-md:pl-2">
          {props.title}
        </h2>
        <button
          aria-label={t("windows.close")}
          className="grid size-8 place-items-center rounded text-term-muted hover:bg-term-raised hover:text-term-ink"
          onClick={() => requestClose(id)}
          title={`${t("windows.close")} (Esc)`}
          type="button"
        >
          <Icon className="size-5" name="x" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
    </div>
  );
}
