---
"@headless-lms/core": patch
---

Deleting a library video whose removal at its video host fails now schedules the job `assets.videos.remove` for that video, so the scheduler retries the removal. The same holds when a video is removed after its row could not be saved, or after a refresh found the row gone. When the retry cannot be scheduled, the video's host and key are logged as an error.
