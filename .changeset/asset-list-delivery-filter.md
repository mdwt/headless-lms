---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
---

`GET /api/assets` and the `list_assets` MCP tool take a `delivery` filter: `file` lists the files handed out as the file itself, `hls` the library videos on a video host. Combine `delivery=file` with `downloadable=true` to list what a lesson's file block can hold.
