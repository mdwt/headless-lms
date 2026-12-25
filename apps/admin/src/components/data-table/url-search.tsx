"use client";

import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";

const DEBOUNCE_MS = 250;
const PAGE_KEYS = ["page"];

type UrlSearchProps = {
  placeholder: string;
  label?: string;
  param?: string;
  resetKeys?: string[];
};

function UrlSearchInner({
  placeholder,
  label = "Search",
  param = "q",
  resetKeys = PAGE_KEYS,
}: UrlSearchProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const committed = searchParams.get(param) ?? "";
  const [value, setValue] = useState(committed);
  const [prevCommitted, setPrevCommitted] = useState(committed);
  if (committed !== prevCommitted) {
    setPrevCommitted(committed);
    setValue(committed);
  }

  useEffect(() => {
    const wanted = value.trim();
    if (wanted === committed) return;
    const timer = setTimeout(() => {
      const next = new URLSearchParams(searchParams.toString());
      for (const key of resetKeys) next.delete(key);
      if (wanted) next.set(param, wanted);
      else next.delete(param);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, committed, param, resetKeys, router, pathname, searchParams]);

  return (
    <div className="relative w-full sm:w-72">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-4" />
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        name="search"
        className="border-transparent bg-surface-2/70 pl-9 hover:bg-surface-2 focus-visible:bg-surface"
      />
      {value ? (
        <button
          type="button"
          onClick={() => setValue("")}
          aria-label="Clear search"
          className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded text-ink-4 hover:text-ink"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export function UrlSearch(props: UrlSearchProps) {
  return (
    <Suspense fallback={null}>
      <UrlSearchInner {...props} />
    </Suspense>
  );
}
