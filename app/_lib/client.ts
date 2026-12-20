"use client";

import { useCallback, useEffect, useState } from "react";
import type { Send } from "./bench";

/* The browser's own test workspace, so testers don't see each other's data. */

const KEY = "erp-workspace";
const EVENT = "erp-workspace-change";

const newWorkspace = () => `t-${Math.random().toString(36).slice(2, 8)}`;

function current(): string {
  let ws = localStorage.getItem(KEY);
  if (!ws) {
    ws = newWorkspace();
    localStorage.setItem(KEY, ws);
  }
  return ws;
}

/** The workspace this browser tests in, and a way to start over in an empty one. */
export function useWorkspace() {
  const [workspace, setWorkspace] = useState<string | null>(null);
  useEffect(() => {
    setWorkspace(current());
    const sync = () => setWorkspace(current());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const fresh = useCallback(() => {
    localStorage.setItem(KEY, newWorkspace());
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return { workspace, fresh };
}

/** Headers that put a request in this browser's workspace (and act as `as`, if given). */
export function workspaceHeaders(as?: string): Record<string, string> {
  const headers: Record<string, string> = { "x-erp-workspace": current() };
  if (as) headers["x-erp-actor"] = as;
  return headers;
}

/** Sends to /api/erp from the browser. */
export const send: Send = async (method, path, body, as) => {
  const headers = workspaceHeaders(as);
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`/api/erp${path}`, { method, headers, body });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, data };
};
