---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Removing a person and deleting an organization now succeed, and more commands save their events with their writes.

- **Removing a person** (`removePerson`) no longer answers 409 for a person who wrote posts, comments or messages. Their posts, comments and messages stay with a null author, and who removed a post or comment, or started or locked a chat, is set to null. Their progress, grants, reactions, flags, follows, chat places, notifications, notification settings and devices in the organization are deleted. Their pending invite is canceled in the same transaction and `organization.invite.canceled` is emitted.
- **Null authors**: the `orgUserId` and `author` of a post, the `author` of a comment, the `orgUserId` and `sender` of a message, the chat list's `lastMessage.orgUserId` and the `author` of each flagged item in `listFlags` are nullable: null when the person was removed from the organization. The `orgUserId` of the `discussion.post.*`, `discussion.comment.*` and `discussion.message.*` event rows is nullable for the same reason.
- **Deleting an organization** deletes every row of it in every table; `organization.deleted` stands for all of them. A profile photo that was one of its files is cleared.
- **Migration** `0029_cascade_foreign_keys`: every `org_id` key to `organizations` cascades; `progress_records.org_user_id` cascades; `posts.org_user_id`, `comments.org_user_id` and `messages.org_user_id` are nullable and set only the author to null; `user_profiles (image_asset_org_id, image_asset_id)` sets the photo to null.
- **Events**, each saved in the same transaction as its write:
  - `organization.invite.updated` (`resendInvite`): the invite with its new expiry and inviter.
  - `organization.app.created`, `organization.app.updated`, `organization.app.deleted` (`createApp`, `updateApp`, `deleteApp`): the app.
  - `organization.updated` also follows the platform storing an organization's metadata.
  - `content.event.asset.added`, `content.event.asset.removed`, `content.event.asset.renamed`, `content.event.assets.reordered` (`addEventAsset`, `removeEventAsset`, `renameEventAsset`, `reorderEventAssets`): `eventId` and the event's files in order.
  - `discussion.post.flags.resolved` and `discussion.comment.flags.resolved` (`resolvePostFlags`, `resolveCommentFlags`, and removing a post or comment someone else wrote): the post or comment, where it is, the resolution, who resolved them and when.
  - `discussion.message.flags.resolved` (`resolveMessageFlags`): `messageId`, `chatId`, `communityId`, `resolution`, `resolvedBy`, `resolvedAt`; an automation trigger and webhook event.
  - `discussion.member.blocked` and `discussion.member.unblocked` (`blockMember`, `unblockMember`): `communityId`, `orgUserId`, `blockedOrgUserId`; no public form. `resolveMessageFlags`, `blockMember` and `unblockMember` write inside the unit of work and emit their event when something changed.
  - `identity.profile.updated` (`updateMemberProfile`): the profile; its public form leaves out the photo and the custom fields.
  - `identity.notification_settings.updated`, `identity.device.registered`, `identity.devices.removed`: a person's own state, with no public form.
  - `automation.notifications.filed`, `automation.notifications.read`, `automation.delivery.updated`: automations' own events, never automation triggers.
- The webhook and automation trigger catalog lists every new event that has a public form. The `access:read`, `communities:read`, `communities:moderate`, `events:read` and `progress:read` catalog descriptions state what each covers.
- `listPeople` and `getPerson` read `joinedAt` as when the person became active (when they accepted their invite), not when they were added, and a role's `holders` counts an active person whose pending invite carries the role.
