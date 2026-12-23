import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";

import { Spinner } from "./spinner";

it("does not spin under reduced motion", () => {
  expect(renderToString(<Spinner className="mr-1 size-3.5" />)).toContain(
    "motion-reduce:animate-pulse",
  );
});
