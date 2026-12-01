---
"@headless-lms/adapter-db": patch
---

`getCommunityAnalytics` counts in `activeMembers` only people who wrote in the last 30 days. Posts, comments and messages left without an author by a removed person counted as one more active member.
