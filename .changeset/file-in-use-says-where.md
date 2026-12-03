---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
---

Refusing to delete a file that is in use now says where it is used, for example `This file is used as the thumbnail of the course "Intro to Sales" and as a file in the lesson "Week 1", so it can't be deleted.` `GET /api/assets/:assetId/uses` (`listAssetUses`) lists every use of a file: the kind of use, and for a course, download, community, event, space, lesson or post the item's id and title. A chat message attachment and a profile photo are listed by kind only.
