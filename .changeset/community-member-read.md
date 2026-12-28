---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

`GET /api/communities/{communityId}/members/{orgUserId}` (`getCommunityMember`) returns one member of a community: the row `listCommunityMembers` returns for that person, read with the same statement. Like the list, it is for members of the community; it answers 404 when the caller is not a member of the community and when the person is not a member of it. The MCP server has the same read as `get_community_member`. `EntitlementsQueries` has `getCommunityMember(communityId, orgUserId, scope)`, returning a `CommunityMemberDetail`.
