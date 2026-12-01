---
"@headless-lms/adapter-db": patch
---

Faster reads on large organizations; every response is unchanged.

- `listCourseLearners`, `listEnrollmentSeries` with `contentId` and `getCommunityAnalytics` find the grants that open an item through the item's id and the ids of the bundles that hold it, using the `entitlements` indexes on `(org_id, content_id)` and `(org_id, bundle_id)`, instead of testing every grant of the organization.
