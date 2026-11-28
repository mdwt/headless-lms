"use client";

import { useEffect, useState } from "react";

import { bundleItemTitlesAction } from "@/app/(dashboard)/bundles/actions";
import { grantTargetOf } from "@/lib/api/compose";

export function useBundleTitles(target: string): string | undefined {
  const bundleId = target ? grantTargetOf(target).bundleId : null;
  const [loaded, setLoaded] = useState<{ bundleId: string; text: string } | null>(null);

  useEffect(() => {
    if (!bundleId) return;
    let stale = false;
    bundleItemTitlesAction(bundleId)
      .then(({ titles, more }) => {
        if (stale) return;
        const text =
          titles.length === 0
            ? "This bundle holds nothing you can see yet."
            : `Opens ${titles.join(", ")}${more ? " and more" : ""}.`;
        setLoaded({ bundleId, text });
      })
      .catch(() => {
        if (!stale) setLoaded(null);
      });
    return () => {
      stale = true;
    };
  }, [bundleId]);

  return bundleId && loaded?.bundleId === bundleId ? loaded.text : undefined;
}
