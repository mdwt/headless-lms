---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

`listAutomationTriggers`, `GET /api/automations/triggers`: each trigger has `emailTemplates`, the `sendEmail` templates a workflow on that event can send. A workflow on several triggers can send only the templates every one of them lists; `createAutomation` and `updateAutomation` refuse any other with 400. The `list_automation_triggers` MCP tool returns the same field.
