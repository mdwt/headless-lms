---
"@headless-lms/adapter-db": minor
"@headless-lms/core": minor
"@headless-lms/sdk": minor
---

`listActivities`, `getActivity`: each file's `url` is signed to save the file under its `filename` when opened directly, so a lesson's file link downloads with its name instead of opening the stored key inline. Images, video and audio embedded from the same link still play inline.
