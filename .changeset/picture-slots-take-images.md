---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

The cover of a course, download, event or community (`thumbnailAssetId`) and a space's `coverAssetId`, `backgroundAssetId` and `iconAssetId` take only a ready library image: any other file answers 409 "… can only use an image from the media library here", as the routes describe. A PDF or other document was accepted and its signed URL served as the cover. `ContentAssetReader.libraryAssetsFor` returns each file's `kind`.
