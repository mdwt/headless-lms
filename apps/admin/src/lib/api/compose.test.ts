import { afterEach, describe, expect, it, vi } from "vitest";

import {
  activityPublished,
  buildModuleTree,
  contentTypeOf,
  grantTargetOf,
  grantTargetValue,
} from "./compose";
import type { ActivityNode, Module } from "./types";

const NOW = new Date("2026-06-01T00:00:00.000Z");

describe("contentTypeOf", () => {
  it("reads a content id's type off its prefix", () => {
    expect(contentTypeOf("crs_2QZ4mK")).toBe("course");
    expect(contentTypeOf("dwn_2QZ4mK")).toBe("download");
    expect(contentTypeOf("cmy_2QZ4mK")).toBe("community");
    expect(contentTypeOf("evn_2QZ4mK")).toBe("event");
    expect(contentTypeOf("bun_2QZ4mK")).toBeNull();
    expect(contentTypeOf("crs")).toBeNull();
  });
});

describe("activityPublished", () => {
  it("reads a missing published flag as published, as the server and students do", () => {
    expect(activityPublished({})).toBe(true);
    expect(activityPublished({ published: true })).toBe(true);
    expect(activityPublished({ published: false })).toBe(false);
  });
});

describe("grantTargetValue and grantTargetOf", () => {
  it("round-trips a content item and a bundle into the grant's target", () => {
    expect(grantTargetOf(grantTargetValue({ id: "crs_1", type: "course" }))).toEqual({
      contentId: "crs_1",
      bundleId: null,
    });
    expect(grantTargetOf(grantTargetValue({ id: "bun_1", type: "bundle" }))).toEqual({
      contentId: null,
      bundleId: "bun_1",
    });
  });
});

describe("buildModuleTree", () => {
  it("places each outline activity under its module, in the order given", () => {
    const modules = [{ id: "m1" }, { id: "m2" }] as Module[];
    const activities = [
      { id: "a1", moduleId: "m1" },
      { id: "a2", moduleId: "m2" },
      { id: "a3", moduleId: "m1" },
    ] as ActivityNode[];
    const tree = buildModuleTree(modules, activities);
    expect(tree.map((m) => [m.id, m.activities.map((a) => a.id)])).toEqual([
      ["m1", ["a1", "a3"]],
      ["m2", ["a2"]],
    ]);
  });
});
