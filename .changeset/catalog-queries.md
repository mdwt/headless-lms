---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Courses, modules, activities, downloads, bundles and the content list are read through queries, at one URL each.

A caller sees a course or a download when they hold `courses:read` or `downloads:read` on it, or when it is published and an active grant opens it to them, directly or through a bundle. The same endpoints serve the admin app and a member; `/api/member/courses` and `/api/member/downloads` are removed.

**Reshaped**

- `listCourses`, `GET /api/courses`: any member of the organization may call it and gets the courses they can see; a caller who sees none gets an empty page, no longer a 403. Each row has the course fields (`orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `category`, `thumbnailAssetId`, `settings`, `createdAt`, `updatedAt`), `thumbnailUrl`, `lessonCount` (published activities) and `progress` (`percent`, `completedLessons`, `startedLessons`, `completedAt`), which is null unless the caller holds an active grant to the course. The query takes `page`, `pageSize`, `search`, `status`, `category`, `granted` and `sort`. `granted=true` keeps the published courses a grant opens to the caller, `granted=false` the others. `sort` takes `title`, `slug`, `status`, `category`, `createdAt` and `updatedAt`, each with `-` for descending; another value is a 400.
- `getCourse`, `GET /api/courses/:id`: the same row. 404, no longer 403, for a course the caller cannot see.
- `createCourse` and `updateCourse` return the course as `getCourse` does. `updateCourse` takes `settings`, merged into the current settings.
- `listModules`, `GET /api/courses/:courseId/modules`: each module has `orgId`, `id`, `courseId`, `title`, `seq`, `createdAt`, `updatedAt` and `activities`, each with `id`, `seq`, `title`, `type` and `published`. A caller without `courses:read` on the course gets the published activities only. 404 for a course the caller cannot see.
- `createModule`, `reorderModules`, `updateModule`, `deleteModule`, `reorderActivities`, `createActivity`, `updateActivity` and `deleteActivity` return the modules as `listModules` does.
- `listActivities`, `GET /api/courses/:courseId/activities`, and `getActivity`, `GET /api/courses/:courseId/activities/:activityId`: each activity has `orgId`, `id`, `moduleId`, `courseId`, `seq`, `settings`, `createdAt`, `updatedAt` and `files`, in order, each with `assetId`, `seq`, `url`, `filename`, `contentType`, `size` and `kind`. `files` replaces `assetUrls`. The list is ordered by module and then by position. A caller without `courses:read` on the course gets the published activities only.
- `listDownloads`, `GET /api/downloads`: any member of the organization may call it and gets the downloads they can see. Each row has the download fields (`orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `category`, `thumbnailAssetId`, `createdAt`, `updatedAt`), `thumbnailUrl`, `fileCount` and `totalSize` in bytes. The query takes `page`, `pageSize`, `search`, `status`, `category`, `granted` and `sort`, as `listCourses` does.
- `getDownload`, `GET /api/downloads/:downloadId`: the row of the list with `files`, in order, each with `assetId`, `seq`, `displayName`, `filename`, `contentType`, `size` and `url`, and `accessCount`, the number of people who hold an active grant to the download, null for a caller without `access:read`. 404, no longer 403, for a download the caller cannot see.
- `createDownload`, `updateDownload`, `addDownloadAsset`, `reorderDownloadAssets`, `renameDownloadAsset` and `removeDownloadAsset` return the download as `getDownload` does, in place of the bare download or the list of its files.
- `getBundle`, `GET /api/bundles/:bundleId`: the row of `listBundles`, with `items` (each `contentId`, `type`, `title`).
- `createBundle`, `updateBundle`, `addBundleItem` and `removeBundleItem` return the bundle as `getBundle` does.
- `listBundles`, `GET /api/bundles`: `sort` takes `name`, `createdAt` and `updatedAt`, each with `-` for descending; another value is a 400.

**Removed**

- `listMemberCourses`, `GET /api/member/courses`. Use `listCourses` with `granted=true`.
- `getMemberCourse`, `GET /api/member/courses/:courseId`. Use `getCourse`.
- `listMemberModules`, `GET /api/member/courses/:courseId/modules`. Use `listModules`.
- `listMemberActivities`, `GET /api/member/courses/:courseId/activities`. Use `listActivities`.
- `listMemberDownloads`, `GET /api/member/downloads`. Use `listDownloads` with `granted=true`.
- `getMemberDownload`, `GET /api/member/downloads/:downloadId`. Use `getDownload`; its `files` replace `assets`, and the download fields are at the top level.
- `listActivityOutline`, `GET /api/courses/:courseId/activity-outline`. `listModules` returns each activity's title and published flag.
- `listActivityAssets`, `GET /api/courses/:courseId/activity-assets`. Each activity carries its `files`.
- `listDownloadAssets`, `GET /api/downloads/:downloadId/assets`. `getDownload` returns the files.
- `listBundleItems`, `GET /api/bundles/:bundleId/items`. `getBundle` returns the items.
- `updateCourseSettings`, `PATCH /api/courses/:id/settings`. Send `settings` to `updateCourse`.

**MCP tools**

- `list_courses`, `list_downloads` and `list_bundles` take the filters and sort keys of their endpoints and declare the page they return.
- `list_modules`, `create_module`, `rename_module`, `reorder_modules` and `delete_module` return `{ modules }`, each module with its activities.
- `create_course` and `update_course` return the course. `update_course` takes `settings`; `update_course_settings` is removed.
- `get_download` (was `list_download_files`) returns the download with its files. `create_download`, `update_download`, `add_download_file`, `rename_download_file`, `reorder_download_files` and `remove_download_file` return the same.
- `create_bundle`, `rename_bundle`, `add_bundle_item` and `remove_bundle_item` return the bundle with its items. `list_bundle_items` is removed; `list_bundles` returns each bundle's items.

**For code built on the packages**

- `ContentQueries` and `contentQueryAccess` in `@headless-lms/core/content` also hold the course, module, activity, download, bundle and content list reads, with the scopes `ReadScope` (the scope of the event reads too), `DownloadDetailScope` and `ContentListScope`. `@headless-lms/core/schemas` exports `courseListItemSchema`, `courseDetailSchema`, `courseProgressSummarySchema`, `courseSortSchema`, `moduleListItemSchema`, `moduleActivitySchema`, `activityListItemSchema`, `activityDetailSchema`, `activityFileSchema`, `downloadListItemSchema`, `downloadDetailSchema`, `downloadSortSchema`, `bundleDetailSchema`, `bundleContentSchema` and `bundleSortSchema`, with their types in `@headless-lms/core/types`. `downloadFileSchema` no longer carries the link row's `orgId`, `id`, `downloadId`, `createdAt` and `updatedAt`. `courseViewSchema`, `downloadViewSchema`, `activityViewSchema` and `assetUrlsSchema` are gone, with `CourseView`, `DownloadView`, `ActivityView` and `AssetUrls`.
- `DrizzleContentQueries` in `@headless-lms/adapter-db` serves these reads with the same ports as the event reads. `DrizzleContentRepository` no longer has `listCourses`, `listContent`, `listDownloads` and `listBundles`, `listActivitiesForCourse` takes no settings keys, and `listActivityAssetsForCourse` takes no activity id.
- The server's container has `queries.content`.
- `ContentService` no longer has `listContent`, `listCourses`, `getCourse`, `patchCourseSettings`, `listCourseActivityViews`, `getActivityView`, `listCourseActivityOutline`, `listCourseActivityAssets`, `listDownloads`, `getDownload`, `listDownloadAssets`, `listBundles` and `getBundle`. `findCourse`, `createCourse` and `updateCourse` return the course without `thumbnailUrl`, and `findDownload`, `createDownload` and `updateDownload` the download without it. `updateCourse` takes `settings`. `createModule` and `updateModule` return the module, `saveActivity` the activity, and `reorderModules`, `deleteModule`, `reorderActivities`, `deleteActivity`, the four download file commands, `addBundleItem` and `removeBundleItem` return nothing.
- `MemberReportService` no longer has `listCourses`, `getCourse`, `listModules`, `listActivities`, `listDownloads` and `getDownload`.
