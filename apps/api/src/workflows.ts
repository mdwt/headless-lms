import type { AutomationEngine, Logger } from "@headless-lms/core/types";
import type { Scheduler } from "@headless-lms/core/shared/ports";
import { CloudflareWorkflowsEngine } from "@headless-lms/adapter-workflow-cloudflare/server";
import { HatchetAutomationEngine } from "@headless-lms/adapter-workflow-hatchet";
import type { WorkflowConfig } from "./config.js";

export function buildWorkflows(
  config: WorkflowConfig,
  logger: Logger,
): AutomationEngine & Scheduler {
  return config.adapter === "cloudflare"
    ? new CloudflareWorkflowsEngine(config.cloudflare, logger)
    : new HatchetAutomationEngine(undefined, logger);
}
