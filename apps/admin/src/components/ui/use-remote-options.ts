"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type { ComboboxOption } from "./combobox";

const DEBOUNCE_MS = 250;

export function useRemoteOptions<T extends ComboboxOption = ComboboxOption>(
  load: (query: string) => Promise<T[]>,
  active: boolean,
  known: T[] = [],
) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; options: T[] } | null>(null);
  const [seen, setSeen] = useState<ReadonlyMap<string, T>>(new Map());
  const loadRef = useRef(load);

  useEffect(() => {
    loadRef.current = load;
  });

  const wanted = query.trim();

  useEffect(() => {
    if (!active) return;
    let stale = false;
    const timer = setTimeout(
      async () => {
        try {
          const options = await loadRef.current(wanted);
          if (stale) return;
          setResult({ query: wanted, options });
          setSeen((known) => new Map([...known, ...options.map((o) => [o.value, o] as const)]));
        } catch (err) {
          if (stale) return;
          setResult({ query: wanted, options: [] });
          toast.error("Couldn't search", { description: (err as Error).message });
        }
      },
      wanted ? DEBOUNCE_MS : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [wanted, active]);

  const optionFor = useCallback(
    (value: string) => seen.get(value) ?? known.find((o) => o.value === value),
    [seen, known],
  );

  return {
    optionFor,
    options: result?.options ?? [],
    searching: active && result?.query !== wanted,
    loaded: result !== null,
    onSearch: setQuery,
  };
}
