import { useEffect } from "react";

/** Com `when` verdadeiro, o navegador pergunta antes de fechar ou recarregar a aba (texto clínico não salvo). */
export function useBeforeUnloadWarning(when: boolean) {
  useEffect(() => {
    if (!when) {
      return;
    }

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [when]);
}
