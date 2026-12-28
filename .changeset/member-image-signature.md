---
"@headless-lms/core": minor
"@headless-lms/adapter-storage-s3": minor
"@headless-lms/adapter-storage-minio": minor
"@headless-lms/adapter-defaults": minor
---

Confirming a member upload declared as a PNG, JPEG, GIF, WebP or AVIF image now reads the file's first 64 bytes and refuses it when they are not that format, with the same "The uploaded file is not the declared type" error and cleanup as a wrong stored type. A plain-text file named `x.png` can no longer become a profile photo or a post cover.

`ObjectStorage` has a new method, `readStart(key, length)`, that answers up to the first `length` bytes of an object, and no bytes for an empty one. The S3 and MinIO adapters implement it with a ranged read. A custom storage adapter needs to implement it too.
