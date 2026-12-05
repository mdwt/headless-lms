---
"@headless-lms/adapter-db": patch
---

Deleting an activity renumbers the remaining activities in its module, so their positions stay 0..n-1.
