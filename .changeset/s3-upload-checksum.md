---
"@headless-lms/adapter-storage-s3": patch
---

Presigned uploads no longer carry the checksum of an empty body, which the AWS SDK adds by default and which made an S3-compatible store refuse a browser's PUT of the real file with 400. The client computes and checks checksums only where an S3 operation requires one.
