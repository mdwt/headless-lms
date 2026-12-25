---
"@headless-lms/adapter-storage-s3": patch
---

`list` gives each page of the listing its own 10 seconds, in place of 10 seconds for the whole listing, so a prefix with many objects is listed whole as long as each page answers in time.
