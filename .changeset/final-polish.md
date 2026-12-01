---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Defects found while moving the API onto queries are fixed, and the workflow and webhook lists are paged.

**Added**

- `listAutomations`, `GET /api/automations`, and the MCP tool `list_automations` return a page (`rows`, `total`, `page`, `pageSize`) and take `page`, `pageSize`, `search` (name, description, triggers and action types), `enabled`, `trigger` (one or more trigger types) and `sort` (`name`, `trigger`, `steps`, `createdAt`, `updatedAt`, each with `-` for descending; `-createdAt` when absent). A row keeps its fields.
- `listWebhooks`, `GET /api/automations/webhooks`, and the MCP tool `list_webhooks` return a page and take `page`, `pageSize`, `search` (URL, description and events), `enabled`, `event` (one or more event types) and `sort` (`url`, `events`, `createdAt`, `updatedAt`, each with `-` for descending; `-createdAt` when absent).
- Events `discussion.message.flags.resolved` (`messageId`, `chatId`, `communityId`, `resolution`, `resolvedBy`, `resolvedAt`; an automation trigger and webhook event), `discussion.member.blocked` and `discussion.member.unblocked` (`communityId`, `orgUserId`, `blockedOrgUserId`; no public form). `resolveMessageFlags`, `blockMember` and `unblockMember` write inside the unit of work and emit them when something changed.

**Reshaped**

- `setSpaceSubscription` moved from `PUT /api/member/spaces/:spaceId/subscription` to `PUT /api/communities/:communityId/spaces/:spaceId/subscription`; a space that is not in the community answers 404. The old route is removed.
- `setMessageReaction` and `clearMessageReaction`, `PUT` and `DELETE /api/messages/:messageId/reaction`, return the message as `getMessage` reads it afterwards, in place of `reactions` and `viewerReaction`.
- `getCommunityAnalytics`: `grantsLapsed` and `grantsRenewed` are replaced by `lapsedGrantHolders` (people a grant that opens the community expired for in the last 30 days, each counted once) and `renewedGrantHolders` (of those, the people who hold an active grant that opens it now). `memberCount` counts the members as `listCommunityMembers` does: grant holders of the published community and holders of `communities:read` on it.
- A space's `memberCount` for an `all_members` space counts the members of the community as `listCommunityMembers` does.
- `communities:moderate` counts only inside a community the caller is a member of. A holder who is not a member gets 404 on the community, its spaces, posts, comments, flags and member lists, as for a community that does not exist.
- Query parameters that take `true` or `false` (`team`, `granted`, `grantable`, `flagged`, `bookmarked`, `attending`, `includeOrg`, `unread`, `requests` and the others) are booleans in the spec, the SDK and MCP input. The query string still takes `true` and `false`.
- A filter that takes several values accepts repeated parameters that themselves hold comma-separated values.
- In the spec, a nullable enum lists `null` among its values, so the SDK types it with `| null` (a space's `standing`, a device's `environment`), and a described field that refers to a shared schema keeps its description.
- `listPeople`, `getPerson`: `joinedAt` is when the person became active (when they accepted their invite), not when they were added. A role's `holders` counts an active person whose pending invite carries the role.
- `deleteRole` and a role update that removes a level count each person once, pending invites included, so a role held on an item and on a pending invite counts as one holder, and removing the `org` level is refused while a pending invite carries the role.
- `removeEventAsset` and `renameEventAsset` answer 404 for a file the event does not have.
- `invokeConnectionAction` returns `output` as free-form JSON; `listAvailableIntegrations` and the action and trigger lists describe each field.
- Comments on a draft course or an unpublished lesson are no longer returned to a grant holder without `courses:read`, by `listActivityComments`, `getComment`, `listComments` or in notifications. A notification about a bundle is titled only for `bundles:read` or a grant to that bundle.
- Files a post body shows count as in use, so the unattached-uploads job keeps them.

**Removed**

- `NotificationCategoryService.defaults`, the `fileUrls` parameter of `IdentityServiceImpl` and `eventSight` from `@headless-lms/core/content`.
