---
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Removes 27 `/api/member` routes that called the same core method as a route on the resource's main path. Both sets sat behind the same session check and the permission is checked in the core, so each operation now has one URL.

- **Events**: creating, updating, canceling and deleting an event, its files, the attendee list and adding or removing an attendee are served by `/api/events` only. Removed: `createMemberEvent`, `updateMemberEvent`, `cancelMemberEvent`, `deleteMemberEvent`, `listMemberEventAssets`, `addMemberEventAsset`, `reorderMemberEventAssets`, `renameMemberEventAsset`, `removeMemberEventAsset`, `listMemberEventAttendees`, `addMemberEventAttendee`, `removeMemberEventAttendee`. The member event list, detail, calendar file, register and unregister routes stay.
- **Space membership**: listing a space's members and adding, inviting, approving, declining and removing one are served by `/api/communities/:communityId/spaces/:spaceId` only. Removed: `listSpaceMembers`, `addSpaceMember`, `inviteSpaceMember`, `approveSpaceRequest`, `declineSpaceRequest`, `removeSpaceMember`.
- **Post moderation**: approving, removing and restoring a post, resolving its flags and reading a space's queue are served by `/api/communities/:communityId` only. Removed: `approvePost`, `removePost`, `restorePost`, `resolvePostFlags`, `getSpaceQueue`. An author removes their own post with `removeCommunityPost`.
- **Chat moderation**: the message queue, resolving a message's flags and locking or unlocking a chat are served by `/api/communities/:communityId` only. Removed: `getMemberMessageQueue`, `resolveMessageFlags`, `lockChat`, `unlockChat`.
