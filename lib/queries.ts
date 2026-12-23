import type { QueryClient } from "@tanstack/react-query";

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

export function invalidateFinancialQueries(client: QueryClient) {
  return client.invalidateQueries({
    predicate: ({ queryKey }) =>
      ["overview", "transactions", "userSettings"].some((key) => key === queryKey[0]),
  });
}
