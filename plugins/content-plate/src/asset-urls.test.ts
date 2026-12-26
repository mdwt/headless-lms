import { describe, expect, it } from "vitest";

import { withAssetUrls, withoutAssetUrls } from "./asset-urls";

describe("withAssetUrls", () => {
  it("gives every asset node the url the host served for it, nested ones included", () => {
    const config = [
      { type: "video", assetId: "ast_video", children: [{ text: "" }] },
      {
        type: "column_group",
        children: [{ type: "img", assetId: "ast_image", children: [{ text: "" }] }],
      },
    ];

    expect(
      withAssetUrls(config, {
        ast_video: { url: "https://new/video", delivery: "hls" },
        ast_image: { url: "https://new/image", delivery: "file" },
      }),
    ).toEqual([
      {
        type: "video",
        assetId: "ast_video",
        url: "https://new/video",
        delivery: "hls",
        children: [{ text: "" }],
      },
      {
        type: "column_group",
        children: [
          {
            type: "img",
            assetId: "ast_image",
            url: "https://new/image",
            delivery: "file",
            children: [{ text: "" }],
          },
        ],
      },
    ]);
  });

  it("puts the url and the delivery on an asset-backed node", () => {
    const [node] = withAssetUrls([{ type: "video", assetId: "asset_1", children: [] }], {
      asset_1: { url: "https://play.test/m.m3u8", delivery: "hls" },
    });

    expect(node).toEqual({
      type: "video",
      assetId: "asset_1",
      url: "https://play.test/m.m3u8",
      delivery: "hls",
      children: [],
    });
  });

  it.each(["processing", "failed"] as const)(
    "marks a %s video, which has no link yet",
    (status) => {
      const [node] = withAssetUrls([{ type: "video", assetId: "asset_1", children: [] }], {
        asset_1: { status, url: null, delivery: null, percent: 40, reason: "bad input" },
      });

      expect(node).toEqual({ type: "video", assetId: "asset_1", status, children: [] });
    },
  );

  it("drops an old status once the asset is ready", () => {
    const [node] = withAssetUrls(
      [{ type: "video", assetId: "asset_1", status: "processing", children: [] }],
      { asset_1: { status: "ready", url: "https://play.test/m.m3u8", delivery: "hls" } },
    );

    expect(node).toEqual({
      type: "video",
      assetId: "asset_1",
      url: "https://play.test/m.m3u8",
      delivery: "hls",
      children: [],
    });
  });

  it("strips both from a node whose asset has no link", () => {
    const [node] = withAssetUrls(
      [{ type: "video", assetId: "asset_1", url: "https://x", delivery: "hls", children: [] }],
      {},
    );

    expect(node).not.toHaveProperty("url");
    expect(node).not.toHaveProperty("delivery");
  });

  it("leaves an asset node the host did not serve without a url", () => {
    expect(
      withAssetUrls([{ type: "img", assetId: "ast_gone", url: "https://x", children: [] }], {}),
    ).toEqual([{ type: "img", assetId: "ast_gone", children: [] }]);
  });

  it("keeps the url of external media", () => {
    const config = [{ type: "img", url: "https://example.com/a.png", children: [{ text: "" }] }];

    expect(withAssetUrls(config, {})).toEqual(config);
  });
});

describe("withoutAssetUrls", () => {
  it("drops the url of every asset node and keeps the url of external media", () => {
    expect(
      withoutAssetUrls([
        { type: "img", assetId: "ast_image", url: "https://signed", children: [{ text: "" }] },
        {
          type: "toggle",
          children: [{ type: "file", assetId: "ast_file", url: "https://signed", children: [] }],
        },
        { type: "video", url: "https://youtube.com/watch?v=1", children: [{ text: "" }] },
      ]),
    ).toEqual([
      { type: "img", assetId: "ast_image", children: [{ text: "" }] },
      { type: "toggle", children: [{ type: "file", assetId: "ast_file", children: [] }] },
      { type: "video", url: "https://youtube.com/watch?v=1", children: [{ text: "" }] },
    ]);
  });

  it("keeps the asset id of a processing video and not its status", () => {
    expect(
      withoutAssetUrls([{ type: "video", assetId: "asset_1", status: "processing", children: [] }]),
    ).toEqual([{ type: "video", assetId: "asset_1", children: [] }]);
  });

  it("withoutAssetUrls strips the url and the delivery", () => {
    expect(
      withoutAssetUrls([
        { type: "video", assetId: "asset_1", url: "https://signed", delivery: "hls", children: [] },
        { type: "file", assetId: "asset_2", url: "https://signed", delivery: "file", children: [] },
      ]),
    ).toEqual([
      { type: "video", assetId: "asset_1", children: [] },
      { type: "file", assetId: "asset_2", children: [] },
    ]);
  });
});
