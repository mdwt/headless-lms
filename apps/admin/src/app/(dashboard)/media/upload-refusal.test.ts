import { beforeEach, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { showUploadRefusal } from "./upload-refusal";

const UNCONFIRMED = { refused: "x", code: "upload_unconfirmed" };

beforeEach(() => vi.clearAllMocks());

it("sends the author to the library for a file that is not confirmed yet", () => {
  showUploadRefusal(UNCONFIRMED, "course-crs_1");

  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.info.mock.calls).toEqual([
    [
      "File not confirmed yet",
      {
        id: "upload-course-crs_1",
        description:
          "It is in the media library. Open it there, choose Check again, then pick it here.",
        duration: 15_000,
        closeButton: true,
      },
    ],
  ]);
});

it.each([{ refused: "The file is too large." }, { refused: "Taken", code: "conflict" }])(
  "says that any other upload failed, and why",
  (refusal) => {
    showUploadRefusal(refusal, "course-crs_1");

    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error.mock.calls).toEqual([
      ["Upload failed", { id: "upload-course-crs_1", description: refusal.refused }],
    ]);
  },
);

it("replaces the notice of the same field and leaves another field's", () => {
  showUploadRefusal(UNCONFIRMED, "spc_1-coverAssetId");
  showUploadRefusal(UNCONFIRMED, "spc_1-iconAssetId");
  showUploadRefusal({ refused: "No room" }, "spc_1-coverAssetId");

  const ids = [...toast.info.mock.calls, ...toast.error.mock.calls].map(([, { id }]) => id);
  expect(ids).toEqual([
    "upload-spc_1-coverAssetId",
    "upload-spc_1-iconAssetId",
    "upload-spc_1-coverAssetId",
  ]);
});
