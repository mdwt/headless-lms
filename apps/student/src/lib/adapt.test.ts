import { describe, expect, it } from "vitest";

import { adaptCourse } from "./adapt";
import type {
  Activity as WireActivity,
  Course as WireCourse,
  Module as WireModule,
} from "./api/types";

const course = { id: "crs_1", title: "Wheel throwing" } as WireCourse;
const wheelModule = { id: "m1", title: "Week 1", seq: 0 } as WireModule;

describe("adaptModule", () => {
  it("adaptModule passes each file's url and delivery into assetUrls", () => {
    const activity = {
      id: "act_1",
      moduleId: "m1",
      seq: 0,
      settings: { title: "Centering" },
      files: [
        { assetId: "a1", url: "https://video.example/a1.m3u8", delivery: "hls" },
        { assetId: "a2", url: "https://files.example/a2.mp4", delivery: "file" },
      ],
    } as unknown as WireActivity;

    const [adapted] = adaptCourse(course, [wheelModule], [activity]).modules;

    expect(adapted.lessons[0].assetUrls).toStrictEqual({
      a1: { url: "https://video.example/a1.m3u8", delivery: "hls" },
      a2: { url: "https://files.example/a2.mp4", delivery: "file" },
    });
  });
});
