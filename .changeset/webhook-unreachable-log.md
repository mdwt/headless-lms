---
"@headless-lms/core": minor
"@headless-lms/adapter-workflow-hatchet": minor
---

An unreachable webhook endpoint is logged as one warning per delivery attempt, `webhook endpoint not reached` with the transport `reason`, without a stack. `ActionFailedError` has a `logged` flag for a failure the action has logged itself; the automations service does not log it again, and the Hatchet engine rethrows an action failure for a retry without its stack and logs the Hatchet worker's own line for a failed action attempt at debug.
