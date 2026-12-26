// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), signIn: vi.fn(), signUp: vi.fn() }));
const query = vi.hoisted(() => ({ token: "tok" }));

vi.mock("next/navigation", () => ({
  unstable_rethrow: () => {},
  useSearchParams: () => new URLSearchParams(query),
}));
vi.mock("@/lib/auth/client", () => ({
  authClient: { getSession: auth.getSession },
  signIn: { email: auth.signIn },
  signUp: { email: auth.signUp },
}));
vi.mock("@/components/app-shell/logo", () => ({ Logo: () => null }));

import { InviteView } from "./invite-view";

const UNFINISHED = "We couldn't finish setting up your account. Try again.";

const invite = vi.fn<() => Promise<Response>>();
const accept = vi.fn<() => Promise<Response>>();

let root: Root;

const text = () => document.body.textContent;

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;

const open = () => act(async () => root.render(<InviteView />));

function type(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  return act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(label: string) {
  await act(async () => button(label).click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(button(label).disabled).toBe(false);
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", (url: string) => (url.endsWith("/accept") ? accept() : invite()));
  query.token = "tok";
  auth.getSession.mockReset().mockResolvedValue({ data: null });
  auth.signIn.mockReset().mockResolvedValue({ error: null });
  auth.signUp.mockReset().mockResolvedValue({ error: null });
  invite.mockReset().mockImplementation(async () => Response.json({ email: "staff@example.com" }));
  accept.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("when the accept request does not arrive", () => {
  it("the create-account form says so, and the next press only accepts", async () => {
    await open();
    await vi.waitFor(() => expect(text()).toContain("Join the team"));
    await type("#name", "Sam Staff");
    await type("#password", "correct horse");
    await press("Create account");
    expect(text()).toContain(UNFINISHED);

    accept.mockImplementation(async () => new Response(null, { status: 400 }));
    await press("Create account");
    expect(text()).toContain("Your account was created, but the invitation could not be accepted.");
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(accept).toHaveBeenCalledTimes(2);
  });

  it("the sign-in form says so and can be pressed again", async () => {
    await open();
    await vi.waitFor(() => expect(text()).toContain("Join the team"));
    await act(async () => button("Sign in").click());
    await type("#signin-password", "correct horse");
    await press("Sign in");
    expect(text()).toContain(UNFINISHED);
  });
});
