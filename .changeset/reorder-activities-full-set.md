---
"@headless-lms/core": minor
---

`reorderActivities` (`POST /api/modules/{moduleId}/activities/reorder`) answers 409 "Ordered activity ids do not match the module's activities" unless `orderedIds` holds every activity of the module exactly once. A repeated id was accepted and left a gap in the positions; a missing id answered 409 "This already exists".
