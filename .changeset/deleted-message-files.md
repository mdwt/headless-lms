---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
---

A file sent in a chat can be deleted by its uploader once the message is deleted. It used to count as in use for good. The files of a message that somebody flagged stay, so a moderator can still read them. The job that removes unused member uploads now removes such files too, an hour or more after the upload.

Migration `0038_files_of_deleted_messages` does the same for the messages that are already deleted. Run the migrations with this update.

**Core port:** `DiscussionRepository` has `detachUnlessFlagged`. An implementation of your own has to add it.
