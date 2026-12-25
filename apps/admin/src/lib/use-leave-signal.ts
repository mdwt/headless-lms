"use client";

import { useCallback, useEffect, useRef } from "react";

export function useLeaveSignal(): () => AbortSignal | undefined {
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const mounted = new AbortController();
    controller.current = mounted;
    return () => mounted.abort();
  }, []);

  return useCallback(() => controller.current?.signal, []);
}
