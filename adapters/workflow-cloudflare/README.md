# @headless-lms/adapter-workflow-cloudflare

Cloudflare Workflows implementation of the `AutomationEngine` port from
`@headless-lms/core/types` and the `Scheduler` port from
`@headless-lms/core/shared/ports`: durable execution for dispatched automations,
webhook and notification deliveries, organizations' schedules and scheduled jobs,
without a Hatchet server.

Workflows run inside a Worker and the API is a Node server, so there are two entry
points:

- `/server` exports `CloudflareWorkflowsEngine`, which the API injects as `workflows`.
  It hands work to the Worker and carries out the steps the Worker calls back for, on
  `POST /api/automation-engine/callbacks`.
- `/worker` exports the Worker: a default handler and the classes `AutomationRun`,
  `NotificationDelivery`, `ScheduledJob`, `ScheduleTick` and `JobTimer`.
  `apps/api/worker` in the repository deploys it as is.

```ts
import { CloudflareWorkflowsEngine } from "@headless-lms/adapter-workflow-cloudflare/server";

const container = await createContainer(config, {
  adapters: {
    workflows: (logger) => new CloudflareWorkflowsEngine({ workerUrl, secret }, logger),
  },
});
```

| Work                      | On Cloudflare                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------- |
| An automation run         | An `AutomationRun` instance, one step per attempt at an action                      |
| A notification delivery   | A `NotificationDelivery` instance whose id is the delivery's                        |
| `Scheduler.at` / `cancel` | A `JobTimer` Durable Object per job and key, whose alarm starts a `ScheduledJob`    |
| Schedules, recurring jobs | A Cron Trigger every minute starts a `ScheduleTick`, which asks the API what is due |

An action, a delivery and a job have 3 retries, 5, 25 and 125 seconds apart. A call the
API does not take (it is down, restarting or answers an error status) is not an attempt:
the step is tried again for a day. A call it takes and never answers is one.

The engine and the Worker share one secret. Neither reads the environment of the API:
the installation passes `workerUrl` and `secret`, and the Worker has the bindings in
`apps/api/worker/wrangler.jsonc` and the secret `WORKFLOWS_SECRET`.

Setup, limits and changing from Hatchet: https://github.com/mdwt/headless-lms/blob/main/apps/website/content/docs/adapters/workflows/cloudflare.mdx
