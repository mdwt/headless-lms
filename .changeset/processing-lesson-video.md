---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/adapter-db": minor
"@headless-lms/sdk": minor
"@headless-lms/editor": minor
---

A lesson can be saved while its video is still processing, and it plays the video once it is ready, with no second save.

- **API:** `assetIds` on an activity takes a library video whose `status` is `processing`. A `pending` or `failed` video is still refused with `409`, and so is any other file that is not `ready`. Thumbnails, downloads, events and space images still take only `ready` files.
- **Reads and SDK:** each of an activity's `files` has a `status`: `processing`, `ready` or `failed`. `url` and `delivery` are now nullable, and null unless the file is `ready`. A processing or failed video used to be left out of `files`, so a frontend of your own has to handle a file without a `url`.
- **Editor contract:** `AssetLink` and `UploadedEditorFile` have an optional `status`, `percent` and `reason`, and a nullable `url` and `delivery`. A host can resolve `uploadFile` and `pickAsset` with a video that is still processing, and passes the editor a new `assetUrls` when the video moves on. An editor of your own has to show an asset without a `url`.
- **Core ports:** `libraryAssetsFor` answers for every library file of the organization and gives each one's `status`, where it used to leave out files that are not `ready`.
