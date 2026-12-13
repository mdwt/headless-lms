---
"@headless-lms/core": patch
"@headless-lms/plugin-slack": patch
---

Add displayName, the one way to join a person's first and last name. Slack uses it for the student name in a notification. Callers that already joined those parts with empty ones omitted produce the same text.
