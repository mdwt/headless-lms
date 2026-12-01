import Link from "next/link";
import { Download } from "lucide-react";

import { initials } from "@/lib/format";
import type { DashboardParams } from "@/lib/dashboard";
import { UserMenu } from "@/components/user-menu";
import { HeaderSearch } from "./header-search";

/** Sticky dashboard header (handoff §1): brand · search · downloads · user menu.
 *  Brand is the portal org's name/initial (per-org, not hardcoded). */
export function DashboardHeader({
  studentName,
  studentEmail,
  orgName,
  view,
}: {
  studentName: string;
  studentEmail: string;
  orgName: string;
  view: DashboardParams;
}) {
  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-4 border-b border-line-strong bg-page/85 px-7 py-4 backdrop-blur-[10px]">
      <div className="flex items-center gap-[11px]">
        <div className="grid size-7 place-items-center rounded-[8px] bg-brand text-[16px] font-semibold text-brand-contrast">
          {initials(orgName).charAt(0)}
        </div>
        <span className="text-[20px] font-semibold tracking-[-0.01em]">{orgName}</span>
      </div>
      <div className="flex items-center gap-3">
        <HeaderSearch key={view.q} view={view} />
        <Link
          href="/downloads"
          aria-label="Downloads"
          title="Downloads"
          className="grid size-[38px] place-items-center rounded-full border border-line bg-surface text-ink-2 transition-colors hover:bg-hover-surface"
        >
          <Download className="size-[18px]" strokeWidth={1.7} />
        </Link>
        <UserMenu name={studentName} email={studentEmail} />
      </div>
    </header>
  );
}
