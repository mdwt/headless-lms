import { renderToString } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { pickFilters } from "../../../(builder)/courses/[courseId]/content/[activityId]/_components/editor-pick-filters";

const listAssetsAction = vi.hoisted(() => vi.fn());

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void) => {
    effect();
  },
}));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));
vi.mock("../actions", () => ({ listAssetsAction }));
vi.mock("./asset-card", () => ({ AssetCard: () => null }));
vi.mock("@/lib/api/refusal", () => ({ isRefusal: () => false, UNREACHABLE: "" }));
vi.mock("@/components/ui/input", () => ({ Input: () => null }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: () => null,
  DialogContent: () => null,
  DialogHeader: () => null,
  DialogTitle: () => null,
}));
vi.mock("@/components/data-table/pagination", () => ({ Pagination: () => null }));
vi.stubGlobal("window", { setTimeout: vi.fn(), clearTimeout: vi.fn() });

const { AssetPickerDialog } = await import("./asset-picker-dialog");

const openedFor = (kind: Parameters<typeof pickFilters>[0]) => {
  renderToString(
    <AssetPickerDialog
      open
      {...pickFilters(kind)}
      contentId="crs_1"
      onOpenChange={() => {}}
      onSelect={() => {}}
    />,
  );
  return listAssetsAction.mock.calls;
};

beforeEach(() => {
  listAssetsAction.mockReset().mockResolvedValue({ rows: [], total: 0 });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("the library picker's request", () => {
  it("asks for files that can be saved and are delivered as a file, for a File block", () => {
    expect(openedFor("file")).toEqual([
      [
        { page: 1, pageSize: 20 },
        { contentId: "crs_1", downloadable: true, delivery: "file" },
      ],
    ]);
  });

  it("asks for videos and no other filter, for a video block", () => {
    expect(openedFor("video")).toEqual([
      [{ page: 1, pageSize: 20, filters: { kind: ["video"] } }, { contentId: "crs_1" }],
    ]);
  });
});
