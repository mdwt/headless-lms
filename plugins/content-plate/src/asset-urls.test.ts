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
        ast_video: { url: "https://new/video", delivery: "hls", downloadUrl: null },
        ast_image: { url: "https://new/image", delivery: "file", downloadUrl: "https://new/image" },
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
      asset_1: { url: "https://play.test/m.m3u8", delivery: "hls", downloadUrl: null },
    });

    expect(node).toEqual({
      type: "video",
      assetId: "asset_1",
      url: "https://play.test/m.m3u8",
      delivery: "hls",
      children: [],
    });
  });

  it("puts the download link on a File node, null when the file has none", () => {
    const config = [
      { type: "file", assetId: "ast_video", children: [] },
      { type: "column", children: [{ type: "file", assetId: "ast_streamed", children: [] }] },
    ];

    expect(
      withAssetUrls(config, {
        ast_video: {
          url: "https://play.test/a.m3u8",
          delivery: "hls",
          downloadUrl: "https://files.test/a.mp4",
        },
        ast_streamed: { url: "https://play.test/b.m3u8", delivery: "hls", downloadUrl: null },
      }),
    ).toEqual([
      {
        type: "file",
        assetId: "ast_video",
        url: "https://play.test/a.m3u8",
        delivery: "hls",
        downloadUrl: "https://files.test/a.mp4",
        children: [],
      },
      {
        type: "column",
        children: [
          {
            type: "file",
            assetId: "ast_streamed",
            url: "https://play.test/b.m3u8",
            delivery: "hls",
            downloadUrl: null,
            children: [],
          },
        ],
      },
    ]);
  });

  it("strips every link from a File node whose asset has no link", () => {
    expect(
      withAssetUrls(
        [
          {
            type: "file",
            assetId: "ast_gone",
            url: "https://x",
            delivery: "file",
            downloadUrl: "https://x",
            children: [],
          },
        ],
        {},
      ),
    ).toEqual([{ type: "file", assetId: "ast_gone", children: [] }]);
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

  it("strips the url, the delivery and the download link", () => {
    expect(
      withoutAssetUrls([
        {
          type: "file",
          assetId: "asset_2",
          url: "https://signed",
          delivery: "hls",
          downloadUrl: "https://saved",
          children: [],
        },
        { type: "video", assetId: "asset_1", url: "https://signed", delivery: "hls", children: [] },
      ]),
    ).toEqual([
      { type: "file", assetId: "asset_2", children: [] },
      { type: "video", assetId: "asset_1", children: [] },
    ]);
  });
});
