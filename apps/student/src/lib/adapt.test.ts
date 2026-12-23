import { describe, expect, it } from "vitest";

import { adaptCourse } from "./adapt";
import type {
  Activity as WireActivity,
  Course as WireCourse,
  Module as WireModule,
} from "./api/types";

const course = { id: "crs_1", title: "Wheel throwing" } as WireCourse;
const wheelModule = { id: "m1", title: "Week 1", seq: 0 } as WireModule;

function wireFile(
  file: Pick<WireActivity["files"][number], "assetId" | "seq" | "url" | "delivery" | "downloadUrl">,
): WireActivity["files"][number] {
  return {
    filename: `${file.assetId}.mp4`,
    contentType: "video/mp4",
    size: 1,
    kind: "video",
    ...file,
  };
}

describe("adaptModule", () => {
  it("adaptModule passes each file's url, delivery and download link into assetUrls", () => {
    const activity: WireActivity = {
      orgId: "org_1",
      id: "act_1",
      moduleId: "m1",
      courseId: "crs_1",
      seq: 0,
      settings: { title: "Centering" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      files: [
        wireFile({
          assetId: "a1",
          seq: 0,
          url: "https://video.example/a1.m3u8",
          delivery: "hls",
          downloadUrl: "https://video.example/a1.mp4",
        }),
        wireFile({
          assetId: "a2",
          seq: 1,
          url: "https://files.example/a2.mp4",
          delivery: "file",
          downloadUrl: "https://files.example/a2.mp4",
        }),
        wireFile({
          assetId: "a3",
          seq: 2,
          url: "https://video.example/a3.m3u8",
          delivery: "hls",
          downloadUrl: null,
        }),
      ],
    };

    const [adapted] = adaptCourse(course, [wheelModule], [activity]).modules;

    expect(adapted.lessons[0].assetUrls).toStrictEqual({
      a1: {
        url: "https://video.example/a1.m3u8",
        delivery: "hls",
        downloadUrl: "https://video.example/a1.mp4",
      },
      a2: {
        url: "https://files.example/a2.mp4",
        delivery: "file",
        downloadUrl: "https://files.example/a2.mp4",
      },
      a3: { url: "https://video.example/a3.m3u8", delivery: "hls", downloadUrl: null },
    });
  });
});
