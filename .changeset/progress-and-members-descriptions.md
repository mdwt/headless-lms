---
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Descriptions now match what the code does: `getCourseProgress` answers 401 (not 403) for a session from another organization, and 403 when the invitation is not accepted; `reportProgress` states its completion rule and when it answers 403; the `list_community_members` MCP tool is for members of the community only.
