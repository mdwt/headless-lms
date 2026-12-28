import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

const localNow = vi.hoisted(() => vi.fn<() => Date | null>());

vi.mock("@/lib/format", () => import("../../lib/format"));
vi.mock("@/lib/local-clock", () => ({ useLocalNow: localNow }));

import { LocalGreeting } from "./local-greeting";

const originalZone = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalZone;
  localNow.mockReset();
});

const text = (html: string) => html.replace(/<!-- -->|<[^>]+>/g, "");

const show = () =>
  renderToString(
    <LocalGreeting name="Cara Lee" serverDate="Monday · Dec 28" serverGreeting="Good evening" />,
  );

it("renders the server's text in a different client zone until the local clock is available", () => {
  localNow.mockReturnValue(null);

  process.env.TZ = "UTC";
  const server = show();
  process.env.TZ = "Africa/Johannesburg";
  const firstClientRender = show();

  expect(firstClientRender).toBe(server);
  expect(text(firstClientRender)).toContain("Monday · Dec 28");
  expect(text(firstClientRender)).toContain("Good evening, Cara");
});

it("switches to the viewer's own greeting and date once the local clock is available", () => {
  process.env.TZ = "Africa/Johannesburg";
  localNow.mockReturnValue(new Date("2026-12-28T22:30:00Z"));

  const html = show();

  expect(text(html)).toContain("Tuesday · Dec 29");
  expect(text(html)).toContain("Good morning, Cara");
});
