import { useLayoutEffect, useRef, type RefObject } from "react";
import { moveStart } from "../../lib/video-pricing/src/reorder";

export function useReorderMotion(list: RefObject<HTMLElement | null>, order: string) {
  const tops = useRef(new Map<string, number>());
  const moves = useRef(new Map<string, Animation>());
  const shownOrder = useRef(order);

  useLayoutEffect(() => {
    const rows = Array.from(list.current?.children ?? []) as HTMLElement[];
    const moved = shownOrder.current !== order;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const row of rows) {
      const key = row.dataset.row ?? "";
      const before = tops.current.get(key);
      const top = row.offsetTop;
      if (moved && !still && before !== undefined && before !== top) {
        const inFlight = new DOMMatrix(getComputedStyle(row).transform).m42;
        moves.current.get(key)?.cancel();
        moves.current.set(
          key,
          row.animate(
            [
              { transform: `translateY(${moveStart(before, inFlight, top)}px)` },
              { transform: "translateY(0)" },
            ],
            { duration: 260, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
          ),
        );
      }
      tops.current.set(key, top);
    }
    shownOrder.current = order;
  });
}
