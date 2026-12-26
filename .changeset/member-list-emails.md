---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/adapter-db": minor
"@headless-lms/sdk": minor
---

The member lists of a community and of a space no longer carry email addresses. Those who manage the members read them from two new lists.

- **Removed:** `email` is gone from the rows of `listCommunityMembers` and `listSpaceMembers`, and from the placement that adding, inviting, approving, removing, requesting and accepting a space member return. `search` on both lists matches names only.
- **New:** `GET /api/communities/{communityId}/members/contacts` (`listCommunityMemberContacts`) and `GET /api/spaces/{spaceId}/members/contacts` (`listSpaceMemberContacts`) take the same parameters and return the same rows with `email`, and their `search` matches it too. They require `communities:moderate` on the community, held by a member of it.
- **What to change:** an app that shows or searches by the email of members calls the new list for a person who holds `communities:moderate`. For everyone else it shows `displayName`, which is null for a person who has no name. A holder of `people:read` can still read a person's email with `getPerson` and `listPeople`.
- **MCP:** `list_community_members` and `list_space_members` follow, and `list_community_member_contacts` and `list_space_member_contacts` are new.
- **Core port:** `EntitlementsQueries` has the two new queries. An implementation of your own has to add them.
