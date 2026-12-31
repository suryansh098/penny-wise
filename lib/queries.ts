import type { QueryClient } from "@tanstack/react-query";

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Request failed (${status})`);
    this.status = status;
  }
}

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new HttpError(response.status);
  return response.json();
}

export function invalidateFinancialQueries(client: QueryClient) {
  return client.invalidateQueries({
    predicate: ({ queryKey }) =>
      ["overview", "transactions", "userSettings", "budgets"].some((key) => key === queryKey[0]),
  });
}
