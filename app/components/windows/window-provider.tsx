import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import {
  closeTopWindow,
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
  windows: WindowEntry[];
};

const WindowsContext = createContext<WindowsApi | null>(null);

/**
 * Janelas flutuantes do prontuário. O estado vive na casca (layout), por isso sobrevive à troca de
 * página: abrir outro paciente não fecha a agenda, por exemplo. Nada aqui toca o rascunho clínico.
 */
export function WindowProvider({ children }: { children: ReactNode }) {
  const [windows, setWindows] = useState<WindowEntry[]>([]);

  const open = useCallback((id: string, at?: Point) => setWindows((current) => openWindow(current, id, at)), []);
  const close = useCallback((id: string) => setWindows((current) => closeWindow(current, id)), []);
  const focus = useCallback((id: string) => setWindows((current) => focusWindow(current, id)), []);
  const move = useCallback(
    (id: string, to: Point, size: Size, area: Area) =>
      setWindows((current) => moveWindow(current, id, to, size, area)),
    [],
  );

  // Esc fecha a janela da frente, uma por vez.
  const hasWindows = windows.length > 0;
  useEffect(() => {
    if (!hasWindows) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setWindows(closeTopWindow);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [hasWindows]);

  const api = useMemo(() => ({ close, focus, move, open, windows }), [close, focus, move, open, windows]);

  return <WindowsContext.Provider value={api}>{children}</WindowsContext.Provider>;
}

export function useWindows(): WindowsApi {
  const api = useContext(WindowsContext);
  if (!api) {
    throw new Error("useWindows must be used inside WindowProvider");
  }

  return api;
}
