import { beforeEach, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { showUploadRefusal } from "./upload-refusal";

beforeEach(() => vi.clearAllMocks());

it("sends the author to the library for a file that is not confirmed yet", () => {
  showUploadRefusal({ refused: "x", code: "upload_unconfirmed" });

  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.info.mock.calls).toEqual([
    [
      "File not confirmed yet",
      {
        description:
          "It is in the media library. Open it there, choose Check again, then pick it here.",
        duration: Infinity,
        closeButton: true,
      },
    ],
  ]);
});

it.each([{ refused: "The file is too large." }, { refused: "Taken", code: "conflict" }])(
  "says that any other upload failed, and why",
  (refusal) => {
    showUploadRefusal(refusal);

    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error.mock.calls).toEqual([["Upload failed", { description: refusal.refused }]]);
  },
);
