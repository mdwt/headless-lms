import { KEYS, type TElement } from "platejs";
import { ElementProvider, Plate, usePlateEditor } from "platejs/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const buttons = vi.hoisted(() => new Map<string, () => void>());

vi.mock("./toolbar", async (original) => ({
  ...(await original<typeof import("./toolbar")>()),
  ToolbarButton: (props: { children: ReactNode; onClick: () => void; tooltip: string }) => {
    buttons.set(props.tooltip, props.onClick);
    return <button type="button">{props.children}</button>;
  },
}));

import { MediaToolbarButtons } from "./media-toolbar";

function Toolbar({ element }: { element: TElement }) {
  const editor = usePlateEditor({ value: [element] });

  return (
    <Plate editor={editor}>
      <ElementProvider element={element} entry={[element, [0]]} path={[0]} scope={element.type}>
        <MediaToolbarButtons variant="default" />
      </ElementProvider>
    </Plate>
  );
}

const shownFor = (node: object) =>
  renderToString(<Toolbar element={{ type: KEYS.file, children: [{ text: "" }], ...node }} />);

const open = vi.fn();

beforeEach(() => {
  buttons.clear();
  open.mockReset();
  vi.stubGlobal("window", { open });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the toolbar of a File block", () => {
  it("opens the original of a file delivered as a file", () => {
    shownFor({ assetId: "ast_1", url: "https://files.test/a.pdf", delivery: "file" });
    buttons.get("Original")?.();

    expect(open.mock.calls).toEqual([["https://files.test/a.pdf", "_blank"]]);
  });

  it("opens the url of an embedded file", () => {
    shownFor({ url: "https://example.com/handout.pdf" });
    buttons.get("Original")?.();

    expect(open.mock.calls).toEqual([["https://example.com/handout.pdf", "_blank"]]);
  });

  it("offers no original of a file that plays as HLS", () => {
    shownFor({ assetId: "ast_1", url: "https://play.test/m.m3u8", delivery: "hls" });

    expect(buttons.has("More actions")).toBe(true);
    expect(buttons.has("Original")).toBe(false);
  });

  it("offers no original of a file the host served no link for", () => {
    shownFor({ assetId: "ast_1" });

    expect(buttons.has("More actions")).toBe(true);
    expect(buttons.has("Original")).toBe(false);
  });
});
