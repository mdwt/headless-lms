---
"@headless-lms/adapter-db": patch
---

Faster reads on large organizations; every response is unchanged.

- `listCourseLearners`, `listEnrollmentSeries` with `contentId` and `getCommunityAnalytics` find the grants that open an item through the item's id and the ids of the bundles that hold it, using the `entitlements` indexes on `(org_id, content_id)` and `(org_id, bundle_id)`, instead of testing every grant of the organization.
- `listCommunities`, `getCommunity`, `listSpaces`, `getSpace`, `listCommunityMembers`, `listSpaceMembers` and `getCommunityAnalytics` count and list a community's members by reading the set of active grant holders of the community once (a hashed lookup), instead of testing the grants of every person of the organization one by one. `listSpaceMembers` reads each placement's badge against the space's community.
- `listMemberNotifications`, `getMemberNotification` and `getMemberNotificationUnreadCounts` test whether the caller opens each community once per community, not once per notification, and read the page's notifications by key.
- `listEvents`, `getEvent`, the event calendar, `listEventAttendees`, the event analytics, `getDownload` and `getCourseAnalytics` read the people an item is open to from the grants of that item and its bundles (`openItemsOf`), instead of expanding every active grant of the organization and filtering the result. The event list reads each face's badge person by person.
- A person's badge (`personBadge`) is read as a one-row lookup for that person. Every read that shows a badge per row (chats, messages, posts, comments, notifications, flags, event faces) reads only the badges of the rows it returns; the member lists keep one join across people (`personBadges`).
- `listPeople`: the average progress figure is computed from per-course activity totals and per-person completed counts in one pass instead of one course-progress subquery per person and course; `withoutAccessTo` reads the item's grant holders once; the `team` filter resolves the organization's team roles once instead of once per person.
- `getCourseAnalytics` computes each learner's progress, start and completion from one aggregate over the course's activity records instead of one course-progress subquery per learner.
- `listEntitlements` joins the course, download, community and event of each grant for its title instead of four lookups per grant.
- `listAutomationRuns` and `getAutomationRun` order and count runs on their id, status and times, and read the full row (event, action results) only for the runs on the page.
- `listComments` counts its four status figures in one pass and pages the scoped comments directly when no status or flag filter applies.
- `listCourseLearners` reads progress only for the learners on the page, except when sorting by progress or last activity.
- `listCommunityMembers` sorts and searches on the people's names and reads each member's badge (team, role name) for the page only, except with the `team` filter.
