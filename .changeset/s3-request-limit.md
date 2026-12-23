---
"@headless-lms/adapter-storage-s3": patch
---

`stat`, `list` and `remove` are given up after 10 seconds each, with an error that names the operation, such as `S3 did not answer in 10 s: stat`. Copying an object has no such limit.
