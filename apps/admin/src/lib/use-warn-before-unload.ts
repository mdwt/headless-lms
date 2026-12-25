"use client";

import { useEffect } from "react";

export function useWarnBeforeUnload(isActive: boolean): void {
  useEffect(() => {
    if (!isActive) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isActive]);
}
