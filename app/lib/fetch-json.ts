/**
 * `fetch` de JSON para a interface, que nunca lança. Falha de rede, status de erro e resposta que
 * não é JSON (por exemplo a página de login, se a sessão expirou) viram um resultado; quem chama
 * mostra um aviso na tela em vez de cair na tela de erro (AGENTS.md).
 */
export type FetchJsonResult<T> =
  | { data: T; ok: true }
  | { data?: T; ok: false; status: number | null };

export async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchJsonResult<T>> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch {
    return { ok: false, status: null };
  }

  let data: T;
  try {
    data = (await response.json()) as T;
  } catch {
    return { ok: false, status: response.status };
  }

  return response.ok ? { data, ok: true } : { data, ok: false, status: response.status };
}
