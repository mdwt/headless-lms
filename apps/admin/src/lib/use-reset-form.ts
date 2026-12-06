"use client";

import { useEffect, useEffectEvent } from "react";

export function useResetOnOpen<T>(
  open: boolean,
  id: string | undefined,
  reset: (values: T) => void,
  values: () => T,
): void {
  const apply = useEffectEvent(() => {
    if (!open) return;
    reset(values());
  });
  useEffect(() => {
    apply();
  }, [open, id]);
}

export function useResetWhen<T>(
  reset: (values: T) => void,
  values: () => T,
  first: unknown,
  second?: unknown,
  third?: unknown,
  fourth?: unknown,
): void {
  const apply = useEffectEvent(() => {
    reset(values());
  });
  useEffect(() => {
    apply();
  }, [first, second, third, fourth]);
}
