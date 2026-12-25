"use client";

import type { ComponentProps, FocusEvent, MouseEvent, TouchEvent } from "react";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";

export default function Link({
  href,
  prefetch,
  onMouseEnter,
  onFocus,
  onTouchStart,
  ...props
}: ComponentProps<typeof NextLink>) {
  const router = useRouter();
  const pathname = usePathname();

  function warm() {
    if (prefetch === false || typeof href !== "string") return;
    if (href.split(/[?#]/)[0] === pathname) return;
    router.prefetch(href);
  }

  return (
    <NextLink
      href={href}
      prefetch={false}
      onMouseEnter={(event: MouseEvent<HTMLAnchorElement>) => {
        warm();
        onMouseEnter?.(event);
      }}
      onFocus={(event: FocusEvent<HTMLAnchorElement>) => {
        warm();
        onFocus?.(event);
      }}
      onTouchStart={(event: TouchEvent<HTMLAnchorElement>) => {
        warm();
        onTouchStart?.(event);
      }}
      {...props}
    />
  );
}
