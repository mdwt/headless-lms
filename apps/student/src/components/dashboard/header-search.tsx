"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

import { dashboardHref, type DashboardParams } from "@/lib/dashboard";

export function HeaderSearch({ view }: { view: DashboardParams }) {
  const router = useRouter();
  const [value, setValue] = useState(view.q);
  const [, startTransition] = useTransition();

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(() => {
          router.push(dashboardHref({ ...view, q: value, page: 1 }), { scroll: false });
        });
      }}
      className="flex w-[210px] items-center gap-2 rounded-full border border-line bg-surface px-[15px] py-2 text-[13.5px] text-ink focus-within:border-line-hover"
    >
      <Search className="size-4 shrink-0 text-ink-4" strokeWidth={1.7} />
      <input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Search courses"
        aria-label="Search courses"
        className="w-full min-w-0 bg-transparent outline-none placeholder:text-ink-4"
      />
    </form>
  );
}
