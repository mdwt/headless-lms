import type { ServerSession } from "@/lib/auth/server-session";

export function nextStep(session: ServerSession | null): string | null {
  if (session?.status === "authenticated") return "/";
  if (session?.status === "no-active-org") return "/onboarding/select-organization";
  if (session?.status === "no-organization") return "/onboarding/create-organization";
  return null;
}
