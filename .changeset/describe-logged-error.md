---
"@headless-lms/adapter-db": patch
"@headless-lms/adapter-pubsub-postgres": patch
---

A pooled database connection that fails, and a pub/sub handler that throws, are logged with `describeError`, so an `AggregateError` keeps the cause of the failure instead of an empty message.
