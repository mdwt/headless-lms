---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Admin reads that stay one page at any size. Every admin list now returns one page of rows together with the counts and names a screen shows, so a course or community with tens of thousands of people loads as fast as a small one.

- **Course learners** (`listCourseLearners`): filter by grant status, sort by name, grant date, last activity or progress, and get the number of learners per status for the current search in `counts`. Each row carries `revokedAt` for a revoked grant.
- **Revoke date**: grants record when they were revoked in a new `revokedAt` field, set on revoke and cleared when the grant is given again. Existing revoked grants are backfilled from when they last changed. Entitlement events and webhook payloads carry `revokedAt`; upgrade the API and its workers together, since workers on an earlier version reject the new field.
- **Grants list** (`listEntitlements`): each row carries what it opens, as `target: { type, title }`, bundles included, plus the person's first name, last name and email. The person fields are filled in only for an actor who may see people (`people:read`, or `progress:read` on the course being listed); otherwise they are `null`, and search and sort ignore them.
- **Comments** (`listComments`): the page carries `counts` per status and of comments with an open report, for the same scope and search, whatever `status` and `reported` are.
- **Space roster** (`listCommunitySpaceRoster`, new): a space's places with each person's name and email, filtered by status, searched, and with `counts` per status. People whose role opens every space are left out.
- **Community moderation queue** (`getCommunityQueue`, new, also an MCP tool): the queue of every space in a community in one read, with `counts` of pending posts, flagged posts and flagged comments per space. An optional `limit` (1 to 100, 100 by default) caps how many of each space's oldest entries each list returns. Flagged comments name their space, and the per-space queue (`getCommunitySpaceQueue`) now returns the flagged posts themselves in `flaggedPosts`.
- **Content across types** (`listContent`, new): courses, downloads, communities and events in one list, searched and sorted by title, filtered by `type` and by a list of `ids`. Each type is listed only to an actor who may read it.
- **Role holders** (`listRolesOn`): each holder comes with their first name, last name, email and avatar, and on a community with `communityMember`, whether they can open it (`null` on other content).
- **Titles on rows that point at content**: space links carry `type` and `title`, in API responses and in space event and webhook payloads (events stored before the upgrade, without them, still parse); bundle rows (`listBundles`) carry their `items` with each item's type and title; the item roles on student and team rows carry the item's `title`.
- **Course content**: the activity outline (`listActivityOutline`, new) returns only the settings keys asked for (an activity whose settings are not an object reads as `{}`), and one activity can be read on its own with only its own file links (`getActivity`, new).
- **Pickers**: the student list can leave out people who already hold a content item (`withoutAccessTo`), and the community member list can leave out people who already have a place in a space (`notInSpace`).
- **Performance**:
  - Course and community reads find their grants through the content and bundle indexes instead of scanning the organization's grants.
  - The student and course learner lists page their rows first and compute progress and last activity only for the rows on the page, so a deep page costs the same as the first.
  - Sorting students by progress, last activity or number of grants, and learners by progress or last activity, aggregates the figures in one pass instead of once per person.
  - Course analytics compute their totals and per-lesson figures in one pass each, and no longer group lessons by their whole content.
  - New indexes on `org_users.user_id` and on `progress_records (org_id, target_type, target_id)` keep people lists, pickers, course learners and course analytics fast in large organizations.
- **Postgres JIT off by default**: the database pool runs `SET jit = off` on each new connection before using it, because compiling the admin queries cost far more than running them. Set `DATABASE_JIT=on` (or pass `jit: true` in `createDb`'s pool options) to keep the server's setting.
- **Stable paging**: the grants, comments and bundles lists break ties on id, so rows with the same sort value no longer repeat or go missing across pages.
- **Invited people**: grant rows, space rosters, community members and role holders hide an invited person's name and avatar from the inviting organization until they accept, as the student and learner lists already did, and search on those lists doesn't match the hidden names.
- **Migrations**: two index migrations run first, then `entitlements.revoked_at` is added and backfilled under a 10 second lock timeout, so a blocked table lock fails the migration instead of queueing traffic behind it.
