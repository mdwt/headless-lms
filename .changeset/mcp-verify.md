---
"@headless-lms/server": minor
"@headless-lms/sdk": patch
---

MCP tools declare their output: `tools/list` carries an `outputSchema` for every tool that returns a resource, the same schema the result is shaped by.

`list_automation_actions` returns `{ actions: [...] }` (was `{ result: [...] }`) and `list_automation_triggers` declares its `{ triggers: [...] }` output; both descriptions name what each entry holds and that they need `automations:read`.

The server's instructions say that every connection sees every tool and that each call is checked against the connection's permissions, as `tools/list` behaves.

Tool descriptions name the permission each tool needs (people, roles, apps, workflows, webhooks, access, space and community deletes) and every filter and sort key of `list_courses`, `list_downloads`, `list_events` and `list_access`.

Every tool call is logged with the tool, the organization, the caller, the ids it named and its duration (`mcp tool called`); refused input is logged with the fields that failed (`mcp tool input refused`), and a not-found result as `mcp tool refused`.

The request bodies of `createRole`, `updateRole`, `setOrgRole`, `assignRole` and `createInvite` describe `base`, `levels`, `team`, `permissions`, `roleKey` and `sendEmail`.
