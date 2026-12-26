import { describe, expect, it, vi } from "vitest";

import type { Activity } from "@/lib/api/types";

import { copyActivityFiles, copyNotice } from "./copy-activity-files";

const editor = {
  meta: { type: "plate", version: 1 },
  assetIds: (config: unknown) => (config as { ids: string[] }).ids,
};

function activity(files: string[], content?: { ids: string[]; type?: string }): Activity {
  return {
    files: files.map((assetId) => ({
      assetId,
      status: assetId === "ast_failed" ? "failed" : "ready",
    })),
    settings: content
      ? { content: { type: content.type ?? "plate", version: 1, config: { ids: content.ids } } }
      : { title: "Welcome" },
  } as unknown as Activity;
}

class FakeApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

describe("copyActivityFiles", () => {
  it("links the media the lesson's content uses, a video the read left out among them", async () => {
    const create = vi.fn(async () => undefined);
    const complete = await copyActivityFiles(
      editor,
      activity(["ast_image"], { ids: ["ast_image", "ast_video"] }),
      create,
    );
    expect(create.mock.calls).toEqual([[["ast_image", "ast_video"]]]);
    expect(complete).toBe(true);
  });

  it("falls back to the files when the content gives none", async () => {
    const lessons = [
      activity(["ast_pdf"]),
      activity(["ast_pdf"], { ids: [] }),
      activity(["ast_pdf"], { ids: ["ast_other"], type: "tiptap" }),
      { ...activity(["ast_pdf"]), settings: null },
    ];
    for (const lesson of lessons) {
      const create = vi.fn(async () => undefined);
      expect(await copyActivityFiles(editor, lesson, create)).toBe(true);
      expect(create.mock.calls).toEqual([[["ast_pdf"]]]);
    }
  });

  it("copies the lesson with its files when a video in its content is not available", async () => {
    const create = vi
      .fn<(assetIds: string[]) => Promise<void>>()
      .mockRejectedValueOnce(new FakeApiError(409, "Not available: ast_video"))
      .mockResolvedValueOnce(undefined);
    const complete = await copyActivityFiles(
      editor,
      activity(["ast_image"], { ids: ["ast_image", "ast_video"] }),
      create,
    );
    expect(create.mock.calls).toEqual([[["ast_image", "ast_video"]], [["ast_image"]]]);
    expect(complete).toBe(false);
  });

  it("copies the lesson without a video that failed", async () => {
    const create = vi
      .fn<(assetIds: string[]) => Promise<void>>()
      .mockRejectedValueOnce(new FakeApiError(409, "Not available: ast_failed"))
      .mockResolvedValueOnce(undefined);
    const complete = await copyActivityFiles(
      editor,
      activity(["ast_image", "ast_failed"], { ids: ["ast_image", "ast_failed"] }),
      create,
    );
    expect(create.mock.calls).toEqual([[["ast_image", "ast_failed"]], [["ast_image"]]]);
    expect(complete).toBe(false);
  });

  it("throws every other failure, and a refusal of the files themselves", async () => {
    const down = new FakeApiError(500, "boom");
    const failing = vi.fn(async () => Promise.reject(down));
    await expect(
      copyActivityFiles(editor, activity([], { ids: ["ast_video"] }), failing),
    ).rejects.toBe(down);
    expect(failing).toHaveBeenCalledTimes(1);

    const conflict = new FakeApiError(409, "Not available: ast_pdf");
    const refusing = vi.fn(async () => Promise.reject(conflict));
    await expect(copyActivityFiles(editor, activity(["ast_pdf"]), refusing)).rejects.toBe(conflict);
    expect(refusing).toHaveBeenCalledTimes(1);
  });
});

describe("copyNotice", () => {
  it("is empty when every lesson was copied whole", () => {
    expect(copyNotice([])).toBeNull();
  });

  it("names each lesson whose video is not available and says what to do", () => {
    expect(copyNotice(["Welcome"])).toBe(
      "A video in “Welcome” is not available and is missing from the copy. Remove its block there and add the video again.",
    );
    expect(copyNotice(["Welcome", "Week 1", "Week 2"])).toBe(
      "Videos in “Welcome”, “Week 1” and “Week 2” are not available and are missing from the copy. Remove their blocks there and add the videos again.",
    );
  });
});
