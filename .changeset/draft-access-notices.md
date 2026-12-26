---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": patch
---

A person is told that they have access when they can open the item, and also when their access runs out.

- **Drafts:** a grant to a draft course, download or community sends no notice. When the item goes from draft to published, everyone who holds an active grant that opens it is told: `access.granted` for a course or a download, `community.welcome` for a community. Nobody is told twice when an item is unpublished and published again. A bundle sends its notice only when it holds a published item that the community welcomes don't already cover.
- **Access that runs out:** a grant for a course, a download, an event or a bundle that reaches its `expiresAt` now sends the same notice as one that is ended by hand: `access.revoked`, or `event.revoked` for an event. The push text of `access.revoked` is now "Access ended" and "Your access to {{contentTitle}} has ended".
- **Events:** `content.course.updated`, `content.download.updated` and `content.community.updated` carry `previousStatus` in their metadata when the update set a status, and `unpublishedAt` when an item that was published before is published again.
- **Core ports:** `ContentRepository` has `publishedAmong`, `markUnpublished` and `unpublishedAt`, and `AutomationsRepository` has `usersNotified`. An implementation of your own has to add them.
