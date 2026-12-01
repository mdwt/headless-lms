---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

`createActivity` (`POST /api/modules/{moduleId}/activities`) takes `settings` as a JSON object or null, as `updateActivity` does; a string, number or array answers 400. Such a value was stored as the whole settings, leaving the activity without a title or publish flag.
