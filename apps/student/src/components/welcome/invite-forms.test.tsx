// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ signIn: vi.fn(), signUp: vi.fn(), signOut: vi.fn() }));
const acceptInvite = vi.hoisted(() => vi.fn());
const replace = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error;
  },
  useRouter: () => ({ replace, refresh: vi.fn() }),
}));
vi.mock("@/app/welcome/actions", () => ({ acceptInvite }));
vi.mock("@/lib/auth/client", () => ({
  signIn: { email: auth.signIn },
  signUp: { email: auth.signUp },
  signOut: auth.signOut,
}));
vi.mock("@/lib/utils", () => import("../../lib/utils"));
vi.mock("@/components/auth/auth-heading", () => import("../auth/auth-heading"));
vi.mock("@/components/ui/alert", () => import("../ui/alert"));
vi.mock("@/components/ui/button", () => import("../ui/button"));
vi.mock("@/components/ui/form", () => import("../ui/form"));
vi.mock("@/components/ui/input", () => import("../ui/input"));
vi.mock("@/components/ui/label", () => import("../ui/label"));

import { AcceptInviteCard } from "./accept-invite-card";
import { CreateAccountForm } from "./create-account-form";
import { InviteAuthForm } from "./invite-auth-form";
import { SETUP_UNFINISHED } from "./messages";
import { SignInForm } from "./sign-in-form";

const EMAIL = "learner@example.com";
const lost = new TypeError("Failed to fetch");

let root: Root;

const show = (node: ReactNode) => act(async () => root.render(node));

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;

const alertText = () => document.querySelector('[data-slot="alert"]')?.textContent;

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
    expect(button(label)?.disabled).not.toBe(true);
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  auth.signIn.mockReset().mockResolvedValue({ error: null });
  auth.signUp.mockReset().mockResolvedValue({ error: null });
  acceptInvite.mockReset().mockResolvedValue(null);
  replace.mockReset();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("when the accept request does not arrive", () => {
  it("the create-account form says so and can be pressed again", async () => {
    await show(
      <CreateAccountForm email={EMAIL} name="Sam" onOutcome={() => Promise.reject(lost)} />,
    );
    await type('input[type="password"]', "correct horse");
    await press("Accept invitation");
    expect(alertText()).toBe(SETUP_UNFINISHED);
    expect(button("Accept invitation").disabled).toBe(false);
  });

  it("the sign-in form says so and can be pressed again", async () => {
    await show(<SignInForm email={EMAIL} onSignedIn={() => Promise.reject(lost)} />);
    await type('input[type="password"]', "correct horse");
    await press("Sign in and accept");
    expect(alertText()).toBe(SETUP_UNFINISHED);
    expect(button("Sign in and accept").disabled).toBe(false);
  });

  it("the accept button of a signed-in person says so and can be pressed again", async () => {
    acceptInvite.mockRejectedValueOnce(lost);
    await show(<AcceptInviteCard token="tok" invitedEmail={EMAIL} sessionEmail={EMAIL} />);
    await press("Accept invitation");
    expect(alertText()).toBe(SETUP_UNFINISHED);
    expect(replace).not.toHaveBeenCalled();
    await press("Accept invitation");
    expect(alertText()).toBeUndefined();
    expect(replace).toHaveBeenCalledWith("/");
  });
});

describe("InviteAuthForm", () => {
  it.each([
    ["is lost", () => Promise.reject(lost), SETUP_UNFINISHED],
    ["is refused", () => Promise.resolve({ error: "Try later" }), "Try later"],
  ])("only accepts on the second press when the first accept %s", async (_, answer, message) => {
    acceptInvite.mockImplementationOnce(answer);
    await show(<InviteAuthForm token="tok" email={EMAIL} name="Sam" />);
    await type('input[type="password"]', "correct horse");
    await press("Accept invitation");
    expect(alertText()).toBe(message);
    expect(replace).not.toHaveBeenCalled();

    await press("Accept invitation");
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(acceptInvite.mock.calls).toEqual([["tok"], ["tok"]]);
    expect(replace).toHaveBeenCalledWith("/");
  });

  it("offers sign-in when the address already has an account", async () => {
    auth.signUp.mockResolvedValue({ error: { status: 422 } });
    await show(<InviteAuthForm token="tok" email={EMAIL} name="Sam" />);
    await type('input[type="password"]', "correct horse");
    await press("Accept invitation");
    expect(document.querySelector("h1")!.textContent).toBe("Sign in to accept");
    expect(acceptInvite).not.toHaveBeenCalled();
  });
});
