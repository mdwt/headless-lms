# @headless-lms/adapter-defaults

## 0.7.0

### Minor Changes

- [#328](https://github.com/mdwt/headless-lms/pull/328) [`93a725c`](https://github.com/mdwt/headless-lms/commit/93a725cf42361a564a00faba786172520a2d9c30) Thanks [@mdwt](https://github.com/mdwt)! - Confirming a member upload declared as a PNG, JPEG, GIF, WebP or AVIF image now reads the file's first 64 bytes and refuses it when they are not that format, with the same "The uploaded file is not the declared type" error and cleanup as a wrong stored type. A plain-text file named `x.png` can no longer become a profile photo or a post cover.

  `ObjectStorage` has a new method, `readStart(key, length)`, that answers up to the first `length` bytes of an object, and no bytes for an empty one. The S3 and MinIO adapters implement it with a ranged read. A custom storage adapter needs to implement it too.

### Patch Changes

- Updated dependencies [[`eed1bab`](https://github.com/mdwt/headless-lms/commit/eed1bab1ad7d02bd049014a2506ea8efbfda4bbc), [`0f916e1`](https://github.com/mdwt/headless-lms/commit/0f916e1aea96e84728aa63e26aecc961a675f919), [`6a8fe2e`](https://github.com/mdwt/headless-lms/commit/6a8fe2eb3f68e84bea9cffc8ca47c3e9b857af48), [`ee95bea`](https://github.com/mdwt/headless-lms/commit/ee95bea506f34e5b133bac0eb67044db0a408ef7), [`93a725c`](https://github.com/mdwt/headless-lms/commit/93a725cf42361a564a00faba786172520a2d9c30), [`a982582`](https://github.com/mdwt/headless-lms/commit/a9825825de7840ad249f64d857cd46b7f8e3f7a7), [`74ad521`](https://github.com/mdwt/headless-lms/commit/74ad52187e1a0619b4ac16fdee5bc77effeb1c10), [`31fcea7`](https://github.com/mdwt/headless-lms/commit/31fcea754a5ebdb76d18be56f3695c24248a3a3d), [`afa9426`](https://github.com/mdwt/headless-lms/commit/afa9426026112685db9bf5283c53991ba223a75b), [`a79cf43`](https://github.com/mdwt/headless-lms/commit/a79cf433f93b51eff7198b5f3ebb8bba935cf949)]:
  - @headless-lms/core@0.28.0
  - @headless-lms/adapter-db@0.22.0

## 0.6.6

### Patch Changes

- Updated dependencies [[`25cd4a6`](https://github.com/mdwt/headless-lms/commit/25cd4a6b8dc896a2b44448854ddd6e5b1474506a), [`25cd4a6`](https://github.com/mdwt/headless-lms/commit/25cd4a6b8dc896a2b44448854ddd6e5b1474506a), [`4b7aefc`](https://github.com/mdwt/headless-lms/commit/4b7aefc55efc2c2d59b12ae40da2313fde1001cd), [`25cd4a6`](https://github.com/mdwt/headless-lms/commit/25cd4a6b8dc896a2b44448854ddd6e5b1474506a)]:
  - @headless-lms/core@0.27.0
  - @headless-lms/adapter-db@0.21.0

## 0.6.5

### Patch Changes

- Updated dependencies [[`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37), [`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37), [`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37)]:
  - @headless-lms/core@0.26.0
  - @headless-lms/adapter-db@0.20.0

## 0.6.4

### Patch Changes

- Updated dependencies [[`b93ddbe`](https://github.com/mdwt/headless-lms/commit/b93ddbea003201872142774a911e22b878ca9777), [`0891d59`](https://github.com/mdwt/headless-lms/commit/0891d5963e733509f2fe51f8d28c5a8e3e982de1)]:
  - @headless-lms/core@0.25.0
  - @headless-lms/adapter-db@0.19.0

## 0.6.3

### Patch Changes

- Updated dependencies [[`4944482`](https://github.com/mdwt/headless-lms/commit/494448211606ed555b57bfceb5c3e5446e070286), [`ac8a1ef`](https://github.com/mdwt/headless-lms/commit/ac8a1ef8abe9bd48ac9a52a69a061acf121488f8), [`ac1babf`](https://github.com/mdwt/headless-lms/commit/ac1babfde1ec48519df24600face0ba00af82f2f), [`79cda5c`](https://github.com/mdwt/headless-lms/commit/79cda5c5898257d2e2ca33c68bcd697152f84fab), [`ac8acb5`](https://github.com/mdwt/headless-lms/commit/ac8acb510faa916eee0617da9a801bf7e00c7702)]:
  - @headless-lms/core@0.24.0
  - @headless-lms/adapter-db@0.18.0

## 0.6.2

### Patch Changes

- Updated dependencies [[`eba96ab`](https://github.com/mdwt/headless-lms/commit/eba96abd4b4506b8400db92a5bd224d6c4c44d61)]:
  - @headless-lms/core@0.23.0
  - @headless-lms/adapter-db@0.17.0

## 0.6.1

### Patch Changes

- Updated dependencies [[`d0b6be2`](https://github.com/mdwt/headless-lms/commit/d0b6be2c33a148c8063c513619f74797ca484ff1)]:
  - @headless-lms/core@0.22.0
  - @headless-lms/adapter-db@0.16.1

## 0.6.0

### Minor Changes

- [#238](https://github.com/mdwt/headless-lms/pull/238) [`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b) Thanks [@mdwt](https://github.com/mdwt)! - Pluggable video hosting: a `VideoHost` port, a storage host as the default, and one package per provider for Cloudflare Stream, Mux, Bunny Stream and AWS MediaConvert. Each has two entry points: `/server` is the video host for the API, and `/client` is the browser upload for a frontend. `@headless-lms/video-upload` holds the types every `/client` implements.

  What changed on the wire:

  - The upload ticket of `POST /api/assets` is a union on `protocol`: `put`, `chunked-put` or `tus`. Check `protocol === "put"` before reading `headers`.
  - `size` is required when registering a library video. `asFile` keeps a video as a plain file.
  - Asset reads and activity files carry `delivery` (`file` or `hls`).
  - Assets have two new statuses, `processing` and `failed`.
  - A progress report holds at most 100 items, and an item's `asset` at most 128 characters.
  - `POST /api/assets` answers 503 when the video host does not answer. Nothing is registered.
  - A pending library video's `size` is the size declared when it was registered, replaced by the video host's figure when the host reports one. It was 0 while pending.
  - A `ready` video whose link could not be signed has a null `url` and `downloadUrl`. A video whose host has no file to hand out has a null `downloadUrl`.
  - Adding a file to a download, or attaching one to an event, answers 409 when it is a video whose host has no file to save.
  - `getDownload`, `getEvent` and an activity's files leave out a library video whose link could not be signed. A download's and an event's files also leave out a video whose host has no file to hand out.

  What changed in the editor contract:

  - `uploadFile` rejects with an `UploadNotReadyError` when the host has the file, or was sent it, and it cannot be used yet. Its `code` is `upload_processing` or `upload_unconfirmed`. Show its `message` and where to find the file, and do not ask for the file again.
  - `AssetUrls` values are `{ url, delivery }`, no longer strings.
  - `UploadedEditorFile` has a required `delivery` (`file` or `hls`): what `uploadFile` and `pickAsset` resolve with must carry it.
  - The options of `uploadFile` have a required `kind`, and an optional `onStage` beside `onProgress`.

  What changed in a project `create-headless-lms` scaffolds:

  - `DELIVERY_URL_EXPIRY` must be an integer from 1 to 604800. Any other value stops startup, and the message names the variable.
  - `src/main.ts` calls `container.assets.auditVideoHosts()` before the server starts, and exits with code 1 when a configured video host fails its check.

  What changed for an installation with its own container or database adapter:

  - `AssetsServiceImpl` takes `hosts` (the video hosts), `activeHost` (the id of the one new library videos go to) and `scheduler`.
  - `createAssetLinks` takes a third argument, `{ hosts, logger? }`.
  - `ProgressServiceImpl` takes `scheduler`.
  - `OrganizationServiceImpl` takes `videos`, the assets service's `LibraryVideos`. Deleting an organization reads its library videos first and schedules the job `assets.videos.remove`, which removes them at their hosts.
  - `AssetsRepository` has thirteen new methods: `libraryVideos`, `hostCounts`, `markChecked`, `startProcessing`, `raisePercent`, `replaceKey`, `markVideoReady`, `markFailed`, `expireUpload`, `dueVideos`, `findByHostKey`, `videoUsageByOrg` and `insertUsageReport`. `delete` returns the deleted asset, or null, in place of a boolean.
  - `ProgressRepository` has three new methods: `findById`, `readMedia` and `saveMedia`.
  - The `Asset` type has six new required fields: `host`, `durationSeconds`, `failureReason`, `processingPercent`, `uploadExpiresAt` and `checkedAt`. A repository of your own must return them.
  - `PendingUpload` is a union on `protocol`. Only the `put` member has `method`.
  - `LibraryAssetReader.libraryAssetsFor` returns a required `downloadable` for each asset, and `LibraryAssetRef` has a required `downloadable`.
  - `AssetLinks` has three new required methods: `video`, `videoDownload` and `downloadableHosts`.
  - `AssetsService` has the new methods `libraryVideos`, `scheduleVideoRemoval`, `auditVideoHosts`, `removeVideos`, `refreshVideo`, `videoNotification`, `refreshDueVideos` and `reportVideoUsage`.
  - `ProgressService` has a new method, `flushVideo`.
  - `ContentQueryPorts`, the ports of `DrizzleContentQueries`, has a required `logger`.

  What changed in the Hatchet adapter:

  - Every job run through the job task has an execution timeout of 15 minutes. Before, the Hatchet SDK's default applied.

### Patch Changes

- Updated dependencies [[`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b), [`8ba9324`](https://github.com/mdwt/headless-lms/commit/8ba9324691aa7f41531c2dc36b625c2c12834784), [`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b), [`8ba9324`](https://github.com/mdwt/headless-lms/commit/8ba9324691aa7f41531c2dc36b625c2c12834784), [`8ba9324`](https://github.com/mdwt/headless-lms/commit/8ba9324691aa7f41531c2dc36b625c2c12834784)]:
  - @headless-lms/core@0.21.0
  - @headless-lms/adapter-db@0.16.0

## 0.5.19

### Patch Changes

- [#233](https://github.com/mdwt/headless-lms/pull/233) [`ef98b4a`](https://github.com/mdwt/headless-lms/commit/ef98b4ae167d004f4d2851c455f85167ef489f1b) Thanks [@mdwt](https://github.com/mdwt)! - Logs show a `Date` as its ISO string, a `URL` as its address, a `Map` or `Set` by its entries and a buffer as its byte count, where they used to become `{}` or one field per byte. Credentials are redacted from logged meta, headers and better-auth details: `authorization`, `cookie`, `set-cookie`, `x-api-key`, `apiKey`, `token`, `accessToken`, `refreshToken`, `idToken`, `password` and `clientSecret`. The Hatchet SDK logger throttles only connection failures and reconnect notices, treats messages that differ only in numbers as one, and keeps at most 100 throttled messages.

- Updated dependencies [[`ef98b4a`](https://github.com/mdwt/headless-lms/commit/ef98b4ae167d004f4d2851c455f85167ef489f1b)]:
  - @headless-lms/core@0.20.2
  - @headless-lms/adapter-db@0.15.3

## 0.5.18

### Patch Changes

- Updated dependencies [[`7ad4b1b`](https://github.com/mdwt/headless-lms/commit/7ad4b1bd561421bd2d56a56713c46d9a759a00fb), [`41737ea`](https://github.com/mdwt/headless-lms/commit/41737ea0f1ee5b1b40665e3385f2f74b31fa1325)]:
  - @headless-lms/adapter-db@0.15.2
  - @headless-lms/core@0.20.1

## 0.5.17

### Patch Changes

- Updated dependencies [[`dde01d7`](https://github.com/mdwt/headless-lms/commit/dde01d7ffceefefd4585fe54f64e32e0b2401150)]:
  - @headless-lms/adapter-db@0.15.1

## 0.5.16

### Patch Changes

- Updated dependencies [[`c27db33`](https://github.com/mdwt/headless-lms/commit/c27db3337a4c41d559b29b531f184e32604b09e6)]:
  - @headless-lms/core@0.20.0
  - @headless-lms/adapter-db@0.15.0

## 0.5.15

### Patch Changes

- Updated dependencies [[`5954a1f`](https://github.com/mdwt/headless-lms/commit/5954a1f8fbc7d3be514eee10c3febca30f122216), [`30ae624`](https://github.com/mdwt/headless-lms/commit/30ae624529bb0429c5c3809f20c9dfd75c88433f), [`d37b3a4`](https://github.com/mdwt/headless-lms/commit/d37b3a48d250c5bfc85f5d268d23f18ef64b3e1f), [`ca38bde`](https://github.com/mdwt/headless-lms/commit/ca38bded9ff622cfc084c6f17d0a46ddca7455bf)]:
  - @headless-lms/core@0.19.0
  - @headless-lms/adapter-db@0.14.0

## 0.5.14

### Patch Changes

- Updated dependencies [[`b396c28`](https://github.com/mdwt/headless-lms/commit/b396c28a637cb5a8c744c109c16fbe57eb8a6ecb)]:
  - @headless-lms/core@0.18.1
  - @headless-lms/adapter-db@0.13.1

## 0.5.13

### Patch Changes

- Updated dependencies [[`e933c7d`](https://github.com/mdwt/headless-lms/commit/e933c7d35de0a7603e0e593722fff1d8fbfda43a)]:
  - @headless-lms/core@0.18.0
  - @headless-lms/adapter-db@0.13.0

## 0.5.12

### Patch Changes

- Updated dependencies [[`c0fde74`](https://github.com/mdwt/headless-lms/commit/c0fde74e622c7c4b8830680f13f9c5b6aeaec8c3), [`f627319`](https://github.com/mdwt/headless-lms/commit/f627319f8e7c58064896d716bf8ce09cc06c53ff), [`957ae83`](https://github.com/mdwt/headless-lms/commit/957ae83fa3980ac2308d2033b61ddfef33ba306d), [`09a3a60`](https://github.com/mdwt/headless-lms/commit/09a3a600ec8bfd63bb6e1f89d171275b363ecb48), [`9dc8077`](https://github.com/mdwt/headless-lms/commit/9dc8077df7f536c06db824ac928bfa0da3742662), [`2421963`](https://github.com/mdwt/headless-lms/commit/24219630f824fb1916fb2168a3c6cc1d92cdbb32)]:
  - @headless-lms/core@0.17.0
  - @headless-lms/adapter-db@0.12.0

## 0.5.11

### Patch Changes

- Updated dependencies [[`c3f8f57`](https://github.com/mdwt/headless-lms/commit/c3f8f57ab8aa04ef0c1c97ac6dd81f36036b5c1b), [`47ea1c6`](https://github.com/mdwt/headless-lms/commit/47ea1c67df0ee0be0cdc6edd76a370ca03c85ee7), [`0d5af3e`](https://github.com/mdwt/headless-lms/commit/0d5af3e1763cae74a44dc9fe9bd8e38a9b7d899c), [`278c254`](https://github.com/mdwt/headless-lms/commit/278c254aa85a7b5ccd2c84d689e14d967ec874af), [`26796f2`](https://github.com/mdwt/headless-lms/commit/26796f2192c07bc484ea22ef6edfb5ffc3fa0c43), [`21ed28e`](https://github.com/mdwt/headless-lms/commit/21ed28e6d3a4851016cda1638143177ddb085f99), [`a817535`](https://github.com/mdwt/headless-lms/commit/a817535e474fd81abca06a9ed96541c76ea762da), [`46fc02c`](https://github.com/mdwt/headless-lms/commit/46fc02c7d7952f0fb90c4dba5ebfb344074702c1)]:
  - @headless-lms/adapter-db@0.11.0
  - @headless-lms/core@0.16.0

## 0.5.10

### Patch Changes

- Updated dependencies [[`7a4af5c`](https://github.com/mdwt/headless-lms/commit/7a4af5c8f7d59376d692a12f38916d333be24075)]:
  - @headless-lms/core@0.15.0
  - @headless-lms/adapter-db@0.10.1

## 0.5.9

### Patch Changes

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`80a7f17`](https://github.com/mdwt/headless-lms/commit/80a7f17a7df18188648abdd11531fb9c0cf5e7d4) Thanks [@mdwt](https://github.com/mdwt)! - Fixes found by the end-to-end verification of the people, access, assets, automations, integrations and member routes.

  - `listEntitlements` declares its 404, answered when `contentId` names an item of a type the caller holds no people permission for.
  - `resetRole` answers 404 for a key the organization has no role with, as its description says; it answered 409 "Only a deployment role can be reset".
  - `listPeople`, `listEntitlements`, `listEnrollmentSeries`, `listAutomations`, `listAutomationRuns`, `listWebhooks`, `listAssets`, `getPlatformOrganization` and `resendInvite` answer 400 for a query parameter they do not declare, as the notification list already did. A misspelt filter was ignored and the unfiltered list returned.
  - The `people:read` description names what it opens on the people reads: each person's grant count, average course progress and last activity, the exact `email` lookup, the `withoutAccessTo` filter and a person's progress across courses.
  - Each log line of a request carries `reqId` once. Lines logged through the request's own logger carried it twice, as two keys of one JSON object.
  - `createOrganization` returns the organization as `getOrganization` reads it; its `createdAt` was the authentication record's, a few milliseconds off.
  - The `createOrganization` and `acceptInvite` descriptions say that the session cookie's five-minute cache still names the previous organization, and how to refresh it.
  - `invokeConnectionAction` answers 400 `invalid_input`, naming the fields, when the input does not fit the action's input schema; it answered 502 as if the integration's service had failed. A failure of the integration's service is 502 `action_failed`, which the spec now declares and describes.
  - `markMemberNotificationRead` and `markAllMemberNotificationsRead` log each read mark at info; the first logged nothing and the second only at debug.

- Updated dependencies [[`019dd2c`](https://github.com/mdwt/headless-lms/commit/019dd2c6588e7f062f726ee084e6987dcade920e), [`fff613b`](https://github.com/mdwt/headless-lms/commit/fff613b56478b22a065eda1547a1f4a5377461d9), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`2748d13`](https://github.com/mdwt/headless-lms/commit/2748d13e214a3a0a6c9335719bd09a8773371eba), [`3223f65`](https://github.com/mdwt/headless-lms/commit/3223f655e3e8b5612b33a6aa11e9f0882527e503), [`9c0ef2a`](https://github.com/mdwt/headless-lms/commit/9c0ef2ac537ce0122c2d23d14a8414e58ba669a7), [`9a4f7db`](https://github.com/mdwt/headless-lms/commit/9a4f7dbfc0ea24eb3d420a4ff881ac3b87f058ac), [`84f3878`](https://github.com/mdwt/headless-lms/commit/84f3878b3d7fa75197210aa666b076fbcc9103c3), [`99846d1`](https://github.com/mdwt/headless-lms/commit/99846d1b97b5b679d8b64d32181cfad2bf2f5f7d), [`ef1a385`](https://github.com/mdwt/headless-lms/commit/ef1a3850f2e8aaf7b605ebeaaa6e8c8480310498), [`dc4d750`](https://github.com/mdwt/headless-lms/commit/dc4d75068a47ab47165c854701afbaaf2c477dde), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`a62862c`](https://github.com/mdwt/headless-lms/commit/a62862cdc769f6ebb4fa78260e1b732134cff497), [`bc61bc0`](https://github.com/mdwt/headless-lms/commit/bc61bc0131b32c0a7700751bba9d1f1be42e6956), [`7b45959`](https://github.com/mdwt/headless-lms/commit/7b459591d7333e9b764fb849f2d7e1f49bdd5fca), [`62b0918`](https://github.com/mdwt/headless-lms/commit/62b0918f8f1ecb9881b84356b8999df4a5af33a0), [`91c27b7`](https://github.com/mdwt/headless-lms/commit/91c27b70835cfd2af4b5a24f37b264681a94bd13), [`80a7f17`](https://github.com/mdwt/headless-lms/commit/80a7f17a7df18188648abdd11531fb9c0cf5e7d4), [`8a099a6`](https://github.com/mdwt/headless-lms/commit/8a099a64904620a3f29166103516c0439c7aeaaf)]:
  - @headless-lms/adapter-db@0.10.0
  - @headless-lms/core@0.14.0

## 0.5.8

### Patch Changes

- [#47](https://github.com/mdwt/headless-lms/pull/47) [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6) Thanks [@mdwt](https://github.com/mdwt)! - Released alongside the new core, server, database adapter and SDK, so every package in a project can be upgraded to one consistent set.

- Updated dependencies [[`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6), [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6)]:
  - @headless-lms/core@0.13.0
  - @headless-lms/adapter-db@0.9.0

## 0.5.7

### Patch Changes

- Updated dependencies [[`ad97bb3`](https://github.com/mdwt/headless-lms/commit/ad97bb337be2f7c09c49f0888ca44fdaaeb62834)]:
  - @headless-lms/core@0.12.0
  - @headless-lms/adapter-db@0.8.0

## 0.5.6

### Patch Changes

- Updated dependencies [[`0a1d250`](https://github.com/mdwt/headless-lms/commit/0a1d250f710ac697f07d93b346350363f89316ed)]:
  - @headless-lms/core@0.11.0
  - @headless-lms/adapter-db@0.7.0

## 0.5.5

### Patch Changes

- Updated dependencies [[`b57078e`](https://github.com/mdwt/headless-lms/commit/b57078e0299aeee8f796f9170f6b9155720debb5), [`8a4f692`](https://github.com/mdwt/headless-lms/commit/8a4f69250aa9535954e5b724985169826b7b137e)]:
  - @headless-lms/core@0.10.0
  - @headless-lms/adapter-db@0.6.4

## 0.5.4

### Patch Changes

- Updated dependencies [[`e6ea327`](https://github.com/mdwt/headless-lms/commit/e6ea327d00ed2d84411bbc882dbf51f3fed33f68), [`41766f7`](https://github.com/mdwt/headless-lms/commit/41766f7e66c9614857855e832d05082d7b1bdea7), [`932f883`](https://github.com/mdwt/headless-lms/commit/932f883c8a287e349083d2849a5ccc20a007e141), [`c9a3c48`](https://github.com/mdwt/headless-lms/commit/c9a3c48a547aad25b57d5602da63fb2c35ba3d6a), [`eb3ab88`](https://github.com/mdwt/headless-lms/commit/eb3ab88e7e294d035640c5a7cd55edd3bbfeb24d), [`9f13ac2`](https://github.com/mdwt/headless-lms/commit/9f13ac23d37a814749be2599dd703f4b3260003e)]:
  - @headless-lms/core@0.9.0
  - @headless-lms/adapter-db@0.6.3

## 0.5.3

### Patch Changes

- Updated dependencies [[`ca0f1da`](https://github.com/mdwt/headless-lms/commit/ca0f1da6ce3f92f2cfd0ec02d63df006f8dd0ac8)]:
  - @headless-lms/core@0.8.0
  - @headless-lms/adapter-db@0.6.2

## 0.5.2

### Patch Changes

- [#12](https://github.com/mdwt/headless-lms/pull/12) [`09803d1`](https://github.com/mdwt/headless-lms/commit/09803d113718799a421c6b0c4f5040cf5e5efdd1) Thanks [@mdwt](https://github.com/mdwt)! - The notification process runs apart from org automations. It has its own event bus subscriber, so a notification failure no longer fails the automations handler, and notifications no longer wait for automations to be dispatched. Notification deliveries have their own executor: `AutomationExecutor` no longer has `runDelivery`; an `AutomationEngine` takes a `DeliveryExecutor` through `registerDeliveries`, and `NotificationDelivery` implements it (`run` is now `runDelivery`). `AutomationsServiceImpl` no longer takes `delivery` or `processor`. `InMemoryEventBus` runs every handler even when one throws, then rejects with that error, or an `AggregateError` when several fail, so the outbox redelivers the event.

- Updated dependencies [[`09803d1`](https://github.com/mdwt/headless-lms/commit/09803d113718799a421c6b0c4f5040cf5e5efdd1)]:
  - @headless-lms/core@0.7.0
  - @headless-lms/adapter-db@0.6.1

## 0.5.1

### Patch Changes

- Updated dependencies [[`5906dfa`](https://github.com/mdwt/headless-lms/commit/5906dfa2c2ff2f05a913f0e73ec5911af37b06c7), [`0f1c31c`](https://github.com/mdwt/headless-lms/commit/0f1c31c68cfa57059446b3ef5b7665f54d8f4f98), [`6924b0d`](https://github.com/mdwt/headless-lms/commit/6924b0d941ba149e3c7a8ee250e9e487ef8edf1e)]:
  - @headless-lms/core@0.6.0
  - @headless-lms/adapter-db@0.6.0

## 0.5.0

### Minor Changes

- [`96a06eb`](https://github.com/mdwt/headless-lms/commit/96a06eb1fd501da91f2324bedbb57ed3d3c4e866) Thanks [@mdwt](https://github.com/mdwt)! - Rich post bodies: the server reads a post's body through a `BodyParser` port, which returns its plain text, its mentions and the files it shows. The default `PlainBodyParser` (`@headless-lms/adapter-defaults/body`) reads the body as plain text; the container takes another through `adapters.bodyParser`. Notification and email excerpts use the parsed text.

  A body can show any file its author uploaded: a member upload takes any content type, and its kind (image, video, audio or document) follows the type. `PostView.assets` describes each file the body shows (its URL, kind, filename and size), and `GET /api/member/posts/:postId/assets/:assetId` (`getPostAsset`) serves it to whoever can read the post; a file a browser cannot show inline downloads under its filename. A body holds at most 20 files. A post no longer needs a topic in a space that defines topics. A refused upload names the size limit.

  Breaking: `ServerConfig` requires `memberFileMaxBytes`, the largest member upload that is not an image (`MEMBER_FILE_MAX_BYTES` in the scaffolded config, 100 MB by default).

### Patch Changes

- [`d902c10`](https://github.com/mdwt/headless-lms/commit/d902c1070ca1603a35ef0b525ba0c7899034abec) Thanks [@mdwt](https://github.com/mdwt)! - `describeError` (in `@headless-lms/core/shared/logger`) turns an error into a log line that names the cause: each distinct inner error of an `AggregateError`, and the error code when the message leaves it out. A refused Postgres connect is an `AggregateError` with an empty message, so `outbox poll failed` logged only "AggregateError" and the PubSub adapter's connect and listener errors logged an empty string. The outbox relay, the PubSub adapter and the live chat forwarder and hub use it for their errors, and the relay for the stored `last_error`; `live publish failed` had logged an empty error while PubSub was down.

- Updated dependencies [[`b1e591a`](https://github.com/mdwt/headless-lms/commit/b1e591aec98dd633713f55ee99f424853ea3bd41), [`28b6239`](https://github.com/mdwt/headless-lms/commit/28b6239a2995088e33f877598e4fa116e54a49d3), [`2e99dd4`](https://github.com/mdwt/headless-lms/commit/2e99dd427b59ee7aed21572ebfc12b8039323998), [`d902c10`](https://github.com/mdwt/headless-lms/commit/d902c1070ca1603a35ef0b525ba0c7899034abec), [`4f7fde0`](https://github.com/mdwt/headless-lms/commit/4f7fde0636b5829c477f194334b90f2299576905), [`5364095`](https://github.com/mdwt/headless-lms/commit/536409507d9d4956027c323fca8fdc5d60f19276), [`2a80581`](https://github.com/mdwt/headless-lms/commit/2a805817f266f5fd61b949f842622941b6262927), [`521a1c1`](https://github.com/mdwt/headless-lms/commit/521a1c11f2785dca67cb5c5b55a905ce4d3efcde), [`86a39a0`](https://github.com/mdwt/headless-lms/commit/86a39a04c887fddd787cb700bd40c2f9368907d6), [`96a06eb`](https://github.com/mdwt/headless-lms/commit/96a06eb1fd501da91f2324bedbb57ed3d3c4e866)]:
  - @headless-lms/core@0.5.0
  - @headless-lms/adapter-db@0.5.0

## 0.4.0

### Minor Changes

- [`f9faa8f`](https://github.com/mdwt/headless-lms/commit/f9faa8fb287da9c3c8d8f50194155430d63e8516) Thanks [@mdwt](https://github.com/mdwt)! - Notification subsystem: notification types and recipient rules in code, community and org notification categories, member settings per category, channel and space, push devices, follows and mutes as subscriptions, mentions, reaction and edit events, debounced chat notifications, community digests on their own schedule, and a filtered notification list with unread counts. Timed product work (scheduled posts, grant expiry, digests, the upload sweep) runs as jobs on a new `Scheduler` port.

  Breaking: nothing is seeded for a new org or community, and the seeded automations, the `notify` action and the automation `source` are gone; `GET`/`PUT /api/member/notification-preferences`, the post follow routes and the chat mute routes are removed in favour of notification settings and subscriptions; a `workflows` adapter must implement `Scheduler` beside `AutomationEngine`. The scaffolded `main.ts` starts the outbox relay and the engine after `listen`.

### Patch Changes

- Updated dependencies [[`f9faa8f`](https://github.com/mdwt/headless-lms/commit/f9faa8fb287da9c3c8d8f50194155430d63e8516)]:
  - @headless-lms/core@0.4.0
  - @headless-lms/adapter-db@0.4.0

## 0.3.0

### Minor Changes

- Communities with spaces, posts, chats, moderation and member profiles; an MCP server with OAuth sign-in, connected apps and scoped API keys; access-checked proxy URLs for every file; per-person notification preferences; one API error envelope and request limits; security hardening across automations, auth and webhooks. Breaking: an organization no longer edits a person's name or email.

### Patch Changes

- Updated dependencies []:
  - @headless-lms/core@0.3.0
  - @headless-lms/adapter-db@0.3.0

## 0.2.0

### Minor Changes

- [`0ac4296`](https://github.com/mdwt/headless-lms/commit/0ac429661b55b308d60572445927036d398b522f) Thanks [@mdwt](https://github.com/mdwt)! - Bundles, webhook automations, course and student analytics, admin forgot-password, human-friendly automation trigger labels and self-signup externalId linking, plus API spec and content settings fixes.

### Patch Changes

- Updated dependencies [[`0ac4296`](https://github.com/mdwt/headless-lms/commit/0ac429661b55b308d60572445927036d398b522f)]:
  - @headless-lms/core@0.2.0
  - @headless-lms/adapter-db@0.2.0

## 0.1.0

### Minor Changes

- 0f137b9: Initial public release

### Patch Changes

- Updated dependencies [0f137b9]
  - @headless-lms/core@0.1.0
  - @headless-lms/adapter-db@0.1.0
