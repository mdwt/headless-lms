import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { getMDXComponents } from "./mdx";

const evaluated = vi.hoisted(() => vi.fn());

vi.mock("@/components/mcp/permission-matrix", () => ({ PermissionMatrix: () => null }));
vi.mock("@/components/mcp/tool-catalogue", () => ({ ToolCatalogue: () => null }));
vi.mock("./video-pricing/calculator", () => {
  evaluated();
  return { VideoPricingCalculator: () => <p>The calculator</p> };
});

it("loads the pricing calculator when a page renders it, not when the components are registered", async () => {
  const { VideoPricingCalculator } = getMDXComponents();
  expect(evaluated).not.toHaveBeenCalled();

  renderToString(<VideoPricingCalculator />);
  await vi.waitFor(() => expect(evaluated).toHaveBeenCalledOnce());
});
