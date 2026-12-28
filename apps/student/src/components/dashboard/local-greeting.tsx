"use client";

import { dateLabel, firstName, greeting } from "@/lib/format";
import { useLocalNow } from "@/lib/local-clock";

export function LocalGreeting({
  name,
  serverDate,
  serverGreeting,
}: {
  name: string;
  serverDate: string;
  serverGreeting: string;
}) {
  const now = useLocalNow();

  return (
    <div>
      <div className="mb-[7px] text-[12px] tracking-[0.04em] text-ink-4">
        {now ? dateLabel(now) : serverDate}
      </div>
      <h1 className="text-[33px] font-semibold tracking-[-0.015em]">
        {now ? greeting(now) : serverGreeting}, {firstName(name)}
      </h1>
    </div>
  );
}
