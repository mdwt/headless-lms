// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

import { attachUpload } from "./attach-upload";

const SHOWN_FOR = 300;

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("matchMedia", () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
}));

let root: Root;

beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Toaster duration={SHOWN_FOR} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const notices = () =>
  [...document.querySelectorAll("[data-sonner-toast]")].map((notice) =>
    [...notice.querySelectorAll("[data-title], [data-description]")].map((e) => e.textContent),
  );
const pause = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
async function expectNotices(expected: string[][]) {
  await vi.waitFor(
    async () => {
      await pause();
      expect(notices()).toEqual(expected);
    },
    { timeout: 3000 },
  );
}

const send = (field: string, answer: Asset | Refusal) =>
  act(() =>
    attachUpload(
      new File(["1"], "cover.png"),
      {
        contentId: "evt_1",
        field,
        aim: "set as the event's cover",
        done: "Cover updated",
        failed: "Couldn't update cover",
        attach: async () => null,
      },
      {
        send: async () => answer,
        confirm: vi.fn(),
        remove: vi.fn(),
        offer: vi.fn(),
        withdraw: vi.fn(),
      },
    ),
  );

const TOO_LARGE = { refused: "The file is too large" };
const READY = { id: "ast_1", status: "ready" } as Asset;
const FAILED = { id: "ast_1", status: "failed", failureReason: null } as Asset;
const REFUSED = [["Couldn't update cover", "The file is too large"]];

it.each([
  ["a success", READY, [["Cover updated"]]],
  ["a failure without a reason", FAILED, [["Couldn't update cover"]]],
])("%s never shows the reason of an earlier failure", async (what, answer, expected) => {
  const field = `cover of ${what}`;
  await send(field, TOO_LARGE);
  await expectNotices(REFUSED);
  await send(field, answer);
  await expectNotices(expected);

  await send(field, TOO_LARGE);
  await expectNotices(REFUSED);
  await expectNotices([]);
  await send(field, answer);
  await expectNotices(expected);
});
