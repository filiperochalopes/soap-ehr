import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_FORM_WIDTH,
  PANEL_MIN_WIDTH,
  keyboardPanelWidth,
  parseStoredPanelWidth,
  pointerPanelWidth,
} from "~/lib/panel-width";
import { cn } from "~/lib/utils";

const STORAGE_KEY = "soap-ehr:plugins-panel-width";

function readStoredWidth() {
  try {
    return parseStoredPanelWidth(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function storeWidth(width: number) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    // Só uma preferência de tela: sem armazenamento, a largura volta ao padrão no próximo acesso.
  }
}

/**
 * Formulário à esquerda e coluna PLUGINS à direita, com a divisória arrastável entre os dois
 * (também por teclado: ← →, Shift para passos maiores, Home/End; duplo clique volta ao padrão).
 * A largura é só uma preferência de tela, guardada no navegador. Em telas estreitas a coluna é um
 * painel e não há divisória.
 */
export function SplitLayout(props: { left: ReactNode; right: ReactNode }) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(PANEL_DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const stored = readStoredWidth();
    if (stored) {
      setWidth(stored);
    }
  }, []);

  const containerWidth = () => containerRef.current?.getBoundingClientRect().width ?? 0;

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (dragging && rect) {
      setWidth(pointerPanelWidth({ containerRight: rect.right, pointerX: event.clientX }, rect.width));
    }
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragging) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
      setDragging(false);
      storeWidth(width);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = keyboardPanelWidth(event, width, containerWidth());
    if (next !== null) {
      event.preventDefault();
      setWidth(next);
      storeWidth(next);
    }
  }

  return (
    <div
      className={cn("relative grid min-h-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_var(--panel-col)]", dragging && "select-none")}
      ref={containerRef}
      style={{ "--panel-col": `min(${width}px, calc(100% - ${PANEL_MIN_FORM_WIDTH}px))` } as CSSProperties}
    >
      {props.left}
      {props.right}
      <div
        aria-label={t("split.resize")}
        aria-orientation="vertical"
        aria-valuemax={PANEL_MAX_WIDTH}
        aria-valuemin={PANEL_MIN_WIDTH}
        aria-valuenow={width}
        className="group absolute inset-y-0 z-10 hidden w-2 -translate-x-1/2 cursor-col-resize touch-none outline-none lg:block"
        onDoubleClick={() => {
          setWidth(PANEL_DEFAULT_WIDTH);
          storeWidth(PANEL_DEFAULT_WIDTH);
        }}
        onKeyDown={onKeyDown}
        onLostPointerCapture={() => setDragging(false)}
        onPointerCancel={endDrag}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        role="separator"
        style={{ left: "calc(100% - var(--panel-col))" }}
        tabIndex={0}
        title={t("split.resizeHint")}
      >
        <span
          className={cn(
            "mx-auto block h-full w-px bg-transparent group-hover:bg-term-accent group-focus-visible:bg-term-accent",
            dragging && "bg-term-accent",
          )}
        />
      </div>
    </div>
  );
}
