"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/ui";
import { createResourcePoller } from "@/lib/resource";
import { useLocale } from "./locale-provider";

/** Keep stale data visible on a network failure; discard late responses after navigation. */
export function useResource<T>(url: string, poll = 5000, enabled = true) {
  const locale = useLocale();
  const [state, setState] = useState<{ url: string; data: T | null; error: string }>({
    url,
    data: null,
    error: "",
  });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const poller = useRef<{ url: string; refresh: () => Promise<void> } | null>(null);

  const refresh = useCallback(async () => {
    if (poller.current?.url === url) {
      setIsRefreshing(true);
      try {
        await poller.current.refresh();
      } finally {
        setIsRefreshing(false);
      }
    }
  }, [url]);

  useEffect(() => {
    if (!enabled) {
      poller.current = null;
      return;
    }
    const resource = createResourcePoller<T>({
      load: (signal) => api<T>(url, { signal }),
      interval: poll,
      visible: () => !document.hidden,
      data: (data) => setState({ url, data, error: "" }),
      error: (error) =>
        setState((previous) => ({
          url,
          data: previous.url === url ? previous.data : null,
          error: errorMessage(error, locale),
        })),
    });
    poller.current = { url, refresh: resource.refresh };
    void resource.refresh();
    const onFocus = () => {
      if (!document.hidden) void resource.refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("rubidium:tasks-changed", onFocus);
    return () => {
      resource.stop();
      if (poller.current?.url === url) poller.current = null;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("rubidium:tasks-changed", onFocus);
    };
  }, [url, poll, enabled, locale]);

  const currentData = state.url === url ? state.data : null;
  const currentError = state.url === url ? state.error : "";

  return {
    data: currentData,
    error: currentError,
    isLoading: enabled && currentData === null && !currentError,
    isRefreshing,
    refresh,
  };
}
