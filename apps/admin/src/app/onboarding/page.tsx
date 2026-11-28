import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getServerSession } from "@/lib/auth/server-session";
import { logger } from "@/lib/log";
import { nextStep } from "./next-step";
import { SessionReset } from "./session-reset";

const log = logger.child({ name: "onboarding" });

export const metadata: Metadata = { title: "Setting up — Headless LMS" };

// The single decision point after authentication. It resolves the session and
// sends the user to the one thing they need to do next. A session it cannot
// route is one that has to be re-established, so it is cleared, not bounced.
export default async function OnboardingPage() {
  const session = await getServerSession();
  log.debug({ status: session?.status ?? "none" }, "onboarding routing");
  const next = nextStep(session);
  if (next) redirect(next);
  log.warn({ status: session?.status ?? "none" }, "session cannot be routed, resetting");
  return <SessionReset />;
}
