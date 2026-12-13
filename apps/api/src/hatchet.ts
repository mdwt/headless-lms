import type { Logger } from "@headless-lms/core/shared/ports";

export const HATCHET_UNCONFIGURED = "Hatchet is not configured; automations run in process";

export function workflowsFor<T>(
  token: string | undefined,
  create: (logger: Logger) => T,
): ((logger: Logger) => T) | undefined {
  if (!token) {
    return undefined;
  }
  return create;
}
