import type { ComponentProps } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: ComponentProps<"a">) => <a {...props}>{children}</a>,
}));
vi.mock("@/lib/utils", () => import("../../lib/utils"));
vi.mock("@/components/auth/auth-heading", () => import("../auth/auth-heading"));
vi.mock("@/components/ui/alert", () => import("../ui/alert"));
vi.mock("@/components/ui/button", () => import("../ui/button"));

import { InviteProblem } from "./invite-problem";

const show = (signedIn: boolean) =>
  renderToString(<InviteProblem message="This link was used." signedIn={signedIn} />);

describe("InviteProblem", () => {
  it("leads a signed-in person to their courses, and asks for no new invitation", () => {
    const html = show(true);
    expect(html).toContain("This link was used.");
    expect(html).toContain('href="/"');
    expect(html).toContain("Go to your courses");
    expect(html).not.toContain("send a new invitation");
    expect(html).not.toContain('href="/login"');
  });

  it("leads anyone else to the sign-in page, then says who can send a new invitation", () => {
    const html = show(false);
    expect(html).toContain('href="/login"');
    expect(html).toContain("send a new invitation");
    expect(html).not.toContain('href="/"');
  });
});
