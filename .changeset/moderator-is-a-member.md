---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

`communities:moderate` counts on the community's analytics and grants only for a member of the community, as it does on its other reads. A member holds `communities:read` on the community, or an active grant to it while it is published. A holder of `communities:moderate` who is not a member gets 404 from `getCommunityAnalytics`, from `listEntitlements` and `listEnrollmentSeries` with the community as `contentId`, and from `getEntitlement` for a grant to the community, as for a community that does not exist. A caller with `access:read` and `people:read` still lists every grant, and `analytics:read` still reads the organization's enrollment series. The description of `communities:moderate` in the permission catalog says it counts only for a member.

**Core port:** `EntitlementsScope`, `EntitlementScope` and `EnrollmentSeriesScope` extend `CommunityScope`, `ItemPeopleReach` has no `community`, and `ReportingQueries.getCommunityAnalytics` takes a `CommunityScope`. An implementation of your own has to read the community reach from `communities`.
