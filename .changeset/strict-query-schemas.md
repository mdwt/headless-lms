---
"@headless-lms/server": patch
---

Every list built on `ListQuery` refuses a query parameter it does not declare. Courses, content, bundles, downloads, events, communities and comments were still stripping unknown parameters, so a typo such as `stauts` was ignored. `z.coerce.number()` is rejected by lint; `queryNumber()` is what reads `page`, `pageSize` and `days`, and it refuses a boolean.
