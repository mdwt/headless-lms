import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

export function Pager({
  page,
  lastPage,
  hrefOf,
}: {
  page: number;
  lastPage: number;
  hrefOf: (page: number) => string;
}) {
  if (lastPage <= 1) return null;
  return (
    <nav className="flex items-center justify-center gap-3 text-[13px] text-ink-3">
      {page > 1 && (
        <Link
          href={hrefOf(page - 1)}
          className={buttonVariants({ variant: "ghostOutline", size: "pillSm" })}
        >
          Previous
        </Link>
      )}
      <span className="tabular-nums">
        Page {page} of {lastPage}
      </span>
      {page < lastPage && (
        <Link
          href={hrefOf(page + 1)}
          className={buttonVariants({ variant: "ghostOutline", size: "pillSm" })}
        >
          Next
        </Link>
      )}
    </nav>
  );
}
