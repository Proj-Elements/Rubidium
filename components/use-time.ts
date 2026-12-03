"use client";

import { useEffect, useState } from "react";

/** Shared 15s heartbeat clock so countdowns stay accurate without per-card intervals. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return now;
}
