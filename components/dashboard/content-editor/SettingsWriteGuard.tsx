"use client";
import axios from "axios";
import { useEffect, useRef } from "react";
/**
 * Sends the version the editor loaded with every save, so a colleague's newer save is not overwritten.
 * After a save of our own the version has changed too: it is taken from the answer, so a second save from
 * the same open page is not mistaken for a colleague's edit (it was, on the project page, until 2026-12-09).
 */
export function SettingsWriteGuard({
  endpoint,
  version,
  children,
}: {
  endpoint: string;
  version: string | null;
  children: React.ReactNode;
}) {
  const current = useRef(version);
  useEffect(() => { current.current = version; }, [version]);
  useEffect(() => {
    const ours = (config: { method?: string; url?: string } | undefined) =>
      Boolean(config && (config.method === "put" || config.method === "patch") && config.url?.split("?")[0] === endpoint);
    const request = axios.interceptors.request.use((config) => {
      if (
        ours(config) &&
        config.data &&
        typeof config.data === "object" &&
        !(config.data instanceof FormData)
      )
        config.data = { ...config.data, expectedEditorVersion: current.current };
      return config;
    });
    const response = axios.interceptors.response.use((result) => {
      const next = (result.data as { editorVersion?: unknown } | null)?.editorVersion;
      if (ours(result.config) && typeof next === "string" && next) current.current = next;
      return result;
    });
    return () => { axios.interceptors.request.eject(request); axios.interceptors.response.eject(response); };
  }, [endpoint]);
  return children;
}
