import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

const pressed = vi.hoisted((): (() => void)[] => []);

vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/components/ui/button", () => ({
  Button: ({ onClick }: { onClick?: () => void }) => {
    if (onClick) pressed.push(onClick);
    return null;
  },
}));

import RootError from "./error";

it("asks the server for the page again", () => {
  const retry = vi.fn();
  renderToString(<RootError error={new Error("failed")} unstable_retry={retry} />);
  expect(pressed).toHaveLength(1);
  pressed[0]?.();
  expect(retry).toHaveBeenCalledOnce();
});
