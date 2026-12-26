"use server";

/**
 * The invite landing page's only API call.
 *
 * Runs on the Next server so the browser never talks to the API directly: the
 * session cookie minted by the sign-up/sign-in that just happened rides along on
 * the action request and is forwarded verbatim (see `lib/api/server-call.ts`).
 *
 * The token is the one from the invite link. The API re-derives the invitee's
 * email from the invitation row and refuses a token whose email doesn't match
 * the session, so nothing here is steerable from the query string.
 */
import { unstable_rethrow } from "next/navigation";
import { People } from "@headless-lms/sdk";

import { SETUP_UNFINISHED } from "@/components/welcome/messages";
import { authHeaders } from "@/lib/api/server-call";
import { ApiError } from "@/lib/api/shared";

export type AcceptInviteState = { error: string } | null;

export async function acceptInvite(token: string): Promise<AcceptInviteState> {
  try {
    await People.acceptInvite({ token }, await authHeaders());
  } catch (e) {
    // The redirect server-sdk.ts throws on 401 is not ours to handle. Every
    // other failure becomes a message.
    unstable_rethrow(e);
    return { error: messageFor(e) };
  }
  return null;
}

function messageFor(e: unknown): string {
  if (!(e instanceof ApiError) || e.status >= 500) {
    return SETUP_UNFINISHED;
  }
  if (e.status === 400) {
    return "This invitation is no longer valid. Ask your course admin for a new one.";
  }
  return e.message;
}
