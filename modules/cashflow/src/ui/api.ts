"use client";

import { useCallback, useEffect, useRef } from "react";

export type Api = <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;

/** Calls the module's API under `base`. Errors carry the server's message. */
export function useApi(base: string, headers: Record<string, string> | undefined): Api {
  // Callers often pass a new headers object each render; don't refetch for that.
  const latestHeaders = useRef(headers);
  useEffect(() => {
    latestHeaders.current = headers;
  });
  return useCallback(
    async (method, path, body) => {
      let response: Response;
      try {
        response = await fetch(path ? `${base}/${path}` : base, {
          method,
          headers: { ...latestHeaders.current, ...(body === undefined ? {} : { "content-type": "application/json" }) },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        throw new Error("Can't reach the server. Check your connection and try again.");
      }
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? `The server replied with an error (${response.status}).`);
      return data;
    },
    [base],
  ) as Api;
}
