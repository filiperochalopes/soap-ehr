import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  closeWindow,
  focusWindow,
  moveWindow,
  openWindow,
  type Area,
  type Point,
  type Size,
  type WindowEntry,
} from "~/lib/windows/window-state";

type WindowsApi = {
  close: (id: string) => void;
  focus: (id: string) => void;
  move: (id: string, to: Point, size: Size, area: Area) => void;
  open: (id: string, at?: Point) => void;
  /** Fecha pelo caminho normal (X, Esc): uma janela com alterações pode recusar e perguntar antes. */
  requestClose: (id: string) => void;
  /** A janela registra se aceita fechar agora; `null` remove o registro. */
  setCloseGuard: (id: string, canClose: (() => boolean) | null) => void;
  windows: WindowEntry[];
};

const WindowsContext = createContext<WindowsApi | null>(null);

/**
 * Janelas flutuantes do prontuário. O estado vive na casca (layout), por isso sobrevive à troca de
 * página: abrir outro paciente não fecha a agenda, por exemplo. Nada aqui toca o rascunho clínico.
 */
export function WindowProvider({ children }: { children: ReactNode }) {
  const [windows, setWindows] = useState<WindowEntry[]>([]);
  const windowsRef = useRef(windows);
  windowsRef.current = windows;
  const guards = useRef(new Map<string, () => boolean>());

  const open = useCallback((id: string, at?: Point) => setWindows((current) => openWindow(current, id, at)), []);
  const close = useCallback((id: string) => setWindows((current) => closeWindow(current, id)), []);
  const focus = useCallback((id: string) => setWindows((current) => focusWindow(current, id)), []);
  const move = useCallback(
    (id: string, to: Point, size: Size, area: Area) =>
      setWindows((current) => moveWindow(current, id, to, size, area)),
    [],
  );

  const setCloseGuard = useCallback((id: string, canClose: (() => boolean) | null) => {
    if (canClose) {
      guards.current.set(id, canClose);
    } else {
      guards.current.delete(id);
    }
  }, []);

  const requestClose = useCallback(
    (id: string) => {
      if (guards.current.get(id)?.() === false) {
        return;
      }

      close(id);
    },
    [close],
  );

  // Esc fecha a janela da frente, uma por vez (e respeita a janela que pede confirmação).
  const hasWindows = windows.length > 0;
  useEffect(() => {
    if (!hasWindows) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const top = windowsRef.current[windowsRef.current.length - 1];
      if (event.key === "Escape" && !event.defaultPrevented && top) {
        requestClose(top.id);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [hasWindows, requestClose]);

  const api = useMemo(
    () => ({ close, focus, move, open, requestClose, setCloseGuard, windows }),
    [close, focus, move, open, requestClose, setCloseGuard, windows],
  );

  return <WindowsContext.Provider value={api}>{children}</WindowsContext.Provider>;
}

export function useWindows(): WindowsApi {
  const api = useContext(WindowsContext);
  if (!api) {
    throw new Error("useWindows must be used inside WindowProvider");
  }

  return api;
}

/** A janela `id` só aceita fechar quando `canClose()` devolve `true`; senão, ela mesma avisa e pergunta. */
export function useCloseGuard(id: string, canClose: () => boolean) {
  const { setCloseGuard } = useWindows();
  const latest = useRef(canClose);
  latest.current = canClose;

  useEffect(() => {
    setCloseGuard(id, () => latest.current());
    return () => setCloseGuard(id, null);
  }, [id, setCloseGuard]);
}
