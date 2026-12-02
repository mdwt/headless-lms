---
"@headless-lms/server": patch
---

`page`, `pageSize` and `days` refuse a boolean. An MCP tool called with `"page": true` or `"days": true` answered as if 1 had been sent; it now answers invalid input without running, and a query string such as `?page=true` or `?page=` answers 400 `querystring.page: must be a number`. A number in a query string, such as `?page=2`, and a JSON number are read as before.
