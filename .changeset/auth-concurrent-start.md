---
"@headless-lms/adapter-auth": patch
---

Several API processes starting at once on a database that has no MCP resource row yet all start. The auth engine's database adapter now raises the database driver's own error (for example `duplicate key value violates unique constraint ...`) instead of the query-builder wrapper, so the engine recognizes a concurrent insert of the MCP resource as already done; before, the process that lost the race answered 500 to every auth request until restarted.
