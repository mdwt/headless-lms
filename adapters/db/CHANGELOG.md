# @headless-lms/adapter-db

## 0.9.0

### Minor Changes

- [#47](https://github.com/mdwt/headless-lms/pull/47) [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6) Thanks [@mdwt](https://github.com/mdwt)! - Admin reads that stay one page at any size. Every admin list now returns one page of rows together with the counts and names a screen shows, so a course or community with tens of thousands of people loads as fast as a small one.

  - **Course learners** (`listCourseLearners`): filter by grant status, sort by name, grant date, last activity or progress, and get the number of learners per status for the current search in `counts`. Each row carries `revokedAt` for a revoked grant.
  - **Revoke date**: grants record when they were revoked in a new `revokedAt` field, set on revoke and cleared when the grant is given again. Existing revoked grants are backfilled from when they last changed. Entitlement events and webhook payloads carry `revokedAt`; upgrade the API and its workers together, since workers on an earlier version reject the new field.
  - **Grants list** (`listEntitlements`): each row carries what it opens, as `target: { type, title }`, bundles included, plus the person's first name, last name and email. The person fields are filled in only for an actor who may see people (`people:read`, or `progress:read` on the course being listed); otherwise they are `null`, and search and sort ignore them.
  - **Comments** (`listComments`): the page carries `counts` per status and of comments with an open report, for the same scope and search, whatever `status` and `reported` are.
  - **Space roster** (`listCommunitySpaceRoster`, new): a space's places with each person's name and email, filtered by status, searched, and with `counts` per status. People whose role opens every space are left out.
  - **Community moderation queue** (`getCommunityQueue`, new, also an MCP tool): the queue of every space in a community in one read, with `counts` of pending posts, flagged posts and flagged comments per space. An optional `limit` (1 to 100, 100 by default) caps how many of each space's oldest entries each list returns. Flagged comments name their space, and the per-space queue (`getCommunitySpaceQueue`) now returns the flagged posts themselves in `flaggedPosts`.
  - **Content across types** (`listContent`, new): courses, downloads, communities and events in one list, searched and sorted by title, filtered by `type` and by a list of `ids`. Each type is listed only to an actor who may read it.
  - **Role holders** (`listRolesOn`): each holder comes with their first name, last name, email and avatar, and on a community with `communityMember`, whether they can open it (`null` on other content).
  - **Titles on rows that point at content**: space links carry `type` and `title`, in API responses and in space event and webhook payloads (events stored before the upgrade, without them, still parse); bundle rows (`listBundles`) carry their `items` with each item's type and title; the item roles on student and team rows carry the item's `title`.
  - **Course content**: the activity outline (`listActivityOutline`, new) returns only the settings keys asked for (an activity whose settings are not an object reads as `{}`), and one activity can be read on its own with only its own file links (`getActivity`, new).
  - **Pickers**: the student list can leave out people who already hold a content item (`withoutAccessTo`), and the community member list can leave out people who already have a place in a space (`notInSpace`).
  - **Performance**:
    - Course and community reads find their grants through the content and bundle indexes instead of scanning the organization's grants.
    - The student and course learner lists page their rows first and compute progress and last activity only for the rows on the page, so a deep page costs the same as the first.
    - Sorting students by progress, last activity or number of grants, and learners by progress or last activity, aggregates the figures in one pass instead of once per person.
    - Course analytics compute their totals and per-lesson figures in one pass each, and no longer group lessons by their whole content.
    - New indexes on `org_users.user_id` and on `progress_records (org_id, target_type, target_id)` keep people lists, pickers, course learners and course analytics fast in large organizations.
  - **Postgres JIT off by default**: the database pool runs `SET jit = off` on each new connection before using it, because compiling the admin queries cost far more than running them. Set `DATABASE_JIT=on` (or pass `jit: true` in `createDb`'s pool options) to keep the server's setting.
  - **Stable paging**: the grants, comments and bundles lists break ties on id, so rows with the same sort value no longer repeat or go missing across pages.
  - **Migrations**: two index migrations run first, then `entitlements.revoked_at` is added and backfilled under a 10 second lock timeout, so a blocked table lock fails the migration instead of queueing traffic behind it.

- [#47](https://github.com/mdwt/headless-lms/pull/47) [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6) Thanks [@mdwt](https://github.com/mdwt)! - Each context reads only its own data, and people come through organizations.

  **What an organization sees of a person.** An organization sees a person's profile only through an active org user of its own, read from identity on every read and never copied. For an invited person it sees only the email it typed on its own invite: first name, last name, photo, display name, headline and bio are `null` until they accept, whatever the person told another organization. This holds on every read that names people: the team list, role holders, grants, students, course learners, community members, space rosters, the member directory, event attendees, post and comment authors, mentions, chat participants, and the names in notifications and emails (an invited person is "A member" there).

  - Name sorts put invited people after everyone named, in invite email order. A name search matches an invited person only on their invite email.
  - People without a name sort last in both directions of a name sort (before, a descending name sort put them first).
  - Email templates get the recipient's name from organizations when the mail goes to an org user of an organization (invites, automation emails, notification emails): an invited recipient gets `firstName` and `lastName` `null`, and `recipient.id` is the org user id. Mail about a person's own account (sign-in links, password reset) still names them from their account.
  - Searches of people, content, media library files and comments match `%`, `_` and `\` literally instead of as wildcards.
  - The member directory is in the order of the name each person shows, and is searched by that name only.
  - `email` can now be `null` on `Member`, `RoleHolder`, `Student`, `CourseLearner`, `CommunityMember` and `SpaceRosterEntry`, and `authorEmail` on comments: an invited person whose invite is gone has no email the organization can see.
  - The team list (`GET /api/organizations/people`, `listTeam`) now filters by role and status, searches, sorts and pages in the database instead of loading the whole team. Its query parameters and response are unchanged.

  **For custom adapter authors (breaking).** Each context now has one repository port, and each repository reads only its own context's tables. Data from another context comes through that context's service.

  - `IdentityRepository` takes in the notification settings and device methods. `NotificationSettingsRepository` and `DevicesRepository` are gone. Renamed: `forUsers` → `findSettings`, `apply` → `applySettings`, `switchedOn` → `findSwitchedOn` (now returns user ids), `upsert` → `upsertDevice`, `listForUser` → `findDevices`, `usersWithDevices` → `findUsersWithDevices`, `deleteOwn` → `deleteOwnDevice`, `deleteMany` → `deleteDevices`. New: `findUsersByIds`, `findUsersByEmails`, `findUserIds`, `assetsInUse`.
  - `OrganizationsRepository` takes in every method of `RolesRepository` and `MembersRepository`, which are gone. `teamRows` → `findTeam`; `contentTypeOf` moved to content; `callerFacts` takes the identity user id; `holdersOn` returns role assignments. New: `findOrgUsers`, `findInvitesByEmails`, `findSettings`, `patchSettings`.
  - `SettingsRepository`, `SettingsService` and `DrizzleSettingsRepository` are gone. An organization's settings are read and written through `OrganizationsRepository.findSettings` / `patchSettings`, and content's through `ContentRepository.findSettings` / `patchSettings`.
  - `DiscussionRepository` takes in `PostRepository`, `ChatRepository`, `SubscriptionsRepository`, `MentionsRepository`, `DigestRunRepository` and `PostCommentReader`, which are gone, with one write scope `{ discussion, outbox }`. Renamed:
    - comments: `listByActivity` → `listCommentsByActivity`, `listThreadsByPost` → `listCommentThreadsByPost`, `reactionsOf` → `commentReactionsOf`, `setReaction` → `setCommentReaction`, `insertReport` → `insertCommentReport`, `listOpenReports` → `listOpenCommentReports`, `resolveReportsFor` → `resolveCommentReports`, `listOpenFlagsForSpaces` → `listOpenCommentFlagsForSpaces`. `listComments` takes the lessons in scope with their titles instead of joining them.
    - posts: `insert` → `insertPost`, `update` → `updatePost`, `updateIf` → `updatePostIf`, `find` → `findPost`, `findMany` → `findPosts`, `publishedBetween` → `publishedPostsBetween`, `listPublished` → `listPublishedPosts`, `listByAuthor` → `listPostsByAuthor`, `listBookmarked` → `listBookmarkedPosts`, `listPending` → `listPendingPosts`, `pendingCounts` → `pendingPostCounts`, `reactionsOf` → `postReactionsOf`, `setReaction` → `setPostReaction`, `bookmark` → `bookmarkPost`, `unbookmark` → `unbookmarkPost`, `bookmarkedAmong` → `bookmarkedPostsAmong`, `insertFlag` → `insertPostFlag`, `findFlag` → `findPostFlag`, `listOpenFlags` → `listOpenPostFlags`, `resolveFlags` → `resolvePostFlags`.
    - chats: `findDirect` → `findDirectChat`, `listForUser` → `listChatsForUser`, `inboxRow` → `chatInboxRow`, `participants` → `chatParticipants`, `activeParticipants` → `activeChatParticipants`, `join` → `joinChat`, `markLeft` → `markLeftChat`, `setRead` → `setChatRead`, `unreadFor` → `chatUnreadFor`, `unreadSummary` → `chatUnreadSummary`, `memberStates` → `chatMemberStates`, `findByClientId` → `findMessageByClientId`, `attach` → `attachToMessage`, `attachmentsOf` → `messageAttachmentsOf`, `setReaction` → `setMessageReaction`, `reactionsOf` → `messageReactionsOf`, `block` → `blockMember`, `unblock` → `unblockMember`, `insertFlag` → `insertMessageFlag`, `findFlag` → `findMessageFlag`, `listOpenFlags` → `listOpenMessageFlags`, `resolveFlags` → `resolveMessageFlags`.
    - subscriptions: `upsert` → `upsertSubscription`, `remove` → `removeSubscription`, `forViewer` → `subscriptionsForViewer`, `ofItem` → `subscriptionsOfItem`.
    - mentions: `ofItem` → `mentionsOfItem`, `forItems` → `mentionsForItems`, `sync` → `syncMentions`, `removeItem` → `removeMentions`.
    - digest runs: `listRuns` → `listDigestRuns`, `advance` → `advanceDigestRun`.
    - new: `topicsInUse`, `assetsInUse`.
  - `AutomationsRepository` takes in `AutomationRunsRepository` and `NotificationsRepository`, which are gone. Renamed: `insert` → `insertRun`, `findById` → `findRunById`, `restart` → `restartRun`, `recordOutcome` → `recordRunOutcome`, `list` → `listRuns`; for notifications `insert` → `insertNotifications`, `page` → `listNotifications`, `find` → `findNotification`, `markSent` → `markDeliverySent`, `recordError` → `recordDeliveryError`, `markFailed` → `markDeliveryFailed`.
  - `EntitlementsRepository` reads only grants and space members, with the tx scope `{ entitlements, outbox }`. `hasAccess`, `listAccessibleContent` and `hasCommunityAccess` are replaced by `listGrantTargets`; `contentTypeOf`, `communitiesOpenedBy`, `communityIdsOpenedFor` and `openCommunityIds` are gone. `list` takes org user and target ids instead of joining people and content. `accessAmong`, `countActiveSpaceMembers`, `communityMemberIds` and `grantedOrgUserIds` take target ids; `listGrantsEndingBetween` and `orgIdsWithDueNotices` take the communities content gives. New: `orgIdsWithGrantsEndingBetween`.
  - `ContentRepository`: `topicsInUse` is gone; discussion answers which topics posts use, and `setSpaceTopics` refuses to remove a topic a post took in the meantime (the posts foreign key) with the same conflict. New: `contentTypeOf`, `listActivities`, `listContentTitles`, `findBundleItems`, `listCommunitiesWithBundles`, `assetsInUse`, `findSettings`, `patchSettings`.
  - `AssetsRepository`: `contentTypeOf` is gone, and `listUnreferencedMemberUploads` → `listMemberUploadsBefore`; content, discussion and identity each answer which of those files they use.
  - `AdminReportRepository` and `MemberReportRepository` return org user ids and no person fields; people are named through organizations. `MemberReportRepository.people` is gone; `AdminReportRepository.listTeamInviteEmails` is new.
  - `@headless-lms/adapter-db` no longer exports `DrizzleRolesRepository`, `DrizzleMembersRepository`, `DrizzleNotificationSettingsRepository`, `DrizzleDevicesRepository`, `DrizzlePostRepository`, `DrizzleChatRepository`, `DrizzleSubscriptionsRepository`, `DrizzleMentionsRepository`, `DrizzleDigestRunRepository`, `DrizzleNotificationsRepository`, `DrizzleSettingsRepository`, `orgUserProfileColumns`, `studentProfileColumns`, `studentFirstName` or `studentLastName`. Use the one repository of each context.
  - New service lookups other contexts use: `IdentityService.getUsersByIds`, `getUsersByEmails`, `listUserIds` and `assetsInUse`; `OrganizationService.getOrgUserProfilesByIds`, `listOrgUserIds`, `getOrgUsersByUserIds` and `getOrgUsersByEmails`; `ContentService.contentTypeOf`, `listContentTitles`, `getCourseSettings`, `findBundleItems`, `listCommunitiesWithBundles` and `assetsInUse`; `CourseManagementService.listActivityOutline`; `PostService.topicsInUse`; `DiscussionService.assetsInUse`. `OrgUserProfile` now carries the org user's status and the full profile, with a nullable `email`.

  **For integration authors who construct services themselves (breaking).** Constructor parameters changed:

  - Organizations
    - `OrganizationServiceImpl`: `roles` and `membersRepo` are gone (one `repo`); new `content: () => ContentItemReader` (`listContent`, `contentTypeOf`); `grants` (`GrantReader`) also needs `communityMembersAmong`.
    - `OrgNotificationCategories`: `settings` → `repo` (`OrganizationsRepository`'s `findSettings` and `patchSettings`).
  - Identity
    - `NotificationSettingsServiceImpl`: `repo` is the identity repository (`findSettings`, `applySettings`, `findSwitchedOn`); new `orgUsers` (`OrgUserReader`, `getOrgUsersByUserIds`).
  - Content
    - `ContentService`: new `postTopics: () => PostTopicReader` (`topicsInUse`).
    - `CommunityNotificationCategories`: `communities` and `settings` → `repo` (`ContentRepository`'s `findCommunityById`, `findSettings` and `patchSettings`).
  - Entitlements
    - `EntitlementsServiceImpl`: new `people` (`PeopleReader`: `getOrgUserProfilesByIds`, `listOrgUserIds`); `content` (`ContentReader`) also needs `contentTypeOf`, `listContentTitles`, `findBundleItems` and `listCommunitiesWithBundles`.
  - Assets
    - `AssetsServiceImpl`: new `content: () => ContentTypeReader` and `usage: () => AssetUsageReader[]` (each context that answers which files it uses).
  - Discussion
    - `PostServiceImpl`: `comments`, `subscriptions` and `mentions` are gone; `repo` is the `DiscussionRepository` and `uow` the `DiscussionUnitOfWork`.
    - `ChatServiceImpl`: `subscriptions` and `mentions` are gone; `repo` and `uow` as above.
    - `SubscriptionServiceImpl`: `repo` and `uow` as above.
    - `DiscussionServiceImpl`: `mentions` and `settings` are gone; new `profiles` (`AuthorProfileReader`, now `getOrgUserProfilesByIds`); `content` (`ActivityGetter`) also needs `getCourseSettings` and `listActivityOutline`.
    - `DigestServiceImpl`: `runs` → `repo` (`listDigestRuns`); `uow` is the `DiscussionUnitOfWork`.
    - `DiscussionItemTitles`: `comments` and `messages` → `repo` (`findComment`, `findMessage`).
  - Automations
    - `AutomationsServiceImpl`: `runsRepo` is gone (one `repo`).
    - `NotificationsServiceImpl`, `NotificationProcessor` and `NotificationDelivery`: `repo` picks the renamed `AutomationsRepository` methods.
  - Reporting
    - `AdminReportServiceImpl`: new `people` (`PeopleReader`: `getOrgUserProfilesByIds`, `listOrgUserIds`, `getOrgUsersByEmails`).
    - `MemberReportServiceImpl`: `people` also needs `getOrgUserProfilesByIds` and `listOrgUserIds`.
  - Mail
    - `MailerSources` needs `orgUser(orgId, orgUserId)`. `Mailer.send` takes `{ email, orgUserId }` as the recipient for mail to an org user, or an address for account mail.
    - `NotificationReads.emailOf` is gone.

  **Removed and changed exported types.**

  - Removed: `AuthorRecord`, `CommentWithContext`, `PostCommentReader`, the discussion `PostWriteScope`, `ChatWriteScope`, `SubscriptionWriteScope`, `DigestWriteScope`, `PostUnitOfWork`, `ChatUnitOfWork`, `SubscriptionUnitOfWork` and `DigestUnitOfWork` (use `DiscussionWriteScope` and `DiscussionUnitOfWork`), `CommunityReaders` (entitlements), `SpaceRowLock` (content), `NotificationSettingsRepository`, `DevicesRepository`, `RolesRepository`, `MembersRepository`, `NotificationsRepository` and `AutomationRunsRepository`.
  - `@headless-lms/core/reporting/events`: `EventAttendeeRow` is `{ orgUserId, source, grantedAt }` and `EventFaceRow` is `{ orgUserId }`; `attendeeFace` and `attendeeView` take the person (`OrgUserProfile`) as an argument after the row. New helpers: `peopleById`, `shownName`, `orgImageAssetId`.
  - `DirectoryRow` no longer has `userId`.

### Patch Changes

- Updated dependencies [[`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6), [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6)]:
  - @headless-lms/core@0.13.0

## 0.8.0

### Minor Changes

- [#45](https://github.com/mdwt/headless-lms/pull/45) [`ad97bb3`](https://github.com/mdwt/headless-lms/commit/ad97bb337be2f7c09c49f0888ca44fdaaeb62834) Thanks [@mdwt](https://github.com/mdwt)! - An organization's two hosts become apps. An app is a frontend the organization runs on a domain, with a name and a slug, serving courses, the community, or both. A domain belongs to one app across the installation, and an organization has at most one app that serves courses and one that serves the community. A new organization starts with no app; it creates one in the admin's Settings → Apps or with `POST /api/apps`.

  - `GET`, `POST /api/apps` and `PATCH`, `DELETE /api/apps/:appId` manage them, with the MCP tools `list_apps`, `create_app`, `update_app` and `delete_app`. Listing needs `organizations:read`, the rest `organizations:write`. The SDK has them as `Apps`.
  - Organizations owns apps: `OrgApps` in `@headless-lms/core/organizations` lists, creates, changes and deletes them, gives an organization's apps and the app and organization of a domain, and the container has it as `apps`. `OrganizationsRepository` gains `createApp`, `listApps`, `findAppByDomain`, `updateApp` and `deleteApp`.
  - `GET /api/app` tells a frontend which organization and app the domain of the request is, with no session and no key. It answers for the `Origin` header, or else the `Referer`, and is limited to 100 requests in 10 seconds per client IP address.
  - A session started on an app's domain is for that app's organization. A person with an open invite there gets a session with no organization, and anyone else is refused: a sign-in answers `401`. On an origin in `CLIENT_ORIGIN`, or with no origin, a person in exactly one organization gets a session for it, as before.
  - A request with a session from an app's domain is logged with the app's id, and is a `401` when the session is for another organization.
  - The session reads under `/api/auth` (`GET get-session`, `list-sessions` and `organization/*`) answer `401` too when the session is for another organization than the app's, and `POST organization/set-active` is a `403` there for any organization but the app's. `GET /api/organizations/invites/:token` is a `404` there for an invite to another organization, and `describeInvite` takes the app the request came from.
  - A sign-in link's session is decided by the address the link returns to; the page it was opened from counts only when it names none.
  - The sign-in link email is sent after the request is answered, like the password reset email.
  - Accepting an invite and resetting a password mark the person's email as verified, so a sign-in link opened later leaves their password in place. `SessionAdmin` gains `confirmEmail`, and identity's `sendPasswordChanged` becomes `passwordReset`, which takes the account's id.
  - The bundled sign-in and invite emails name the organization, and the brand only for an email sent outside one.
  - The student sign-in page tells a person with an invitation they have not accepted to open the link in their invitation email, instead of signing them in and out again.
  - With `AUTH_COOKIE_DOMAIN` set, a sign-in from a domain outside it gets a host-only cookie, so an organization's own domain works beside the shared one.
  - The admin app's address, the API's and every origin in `CLIENT_ORIGIN` are refused as an app's domain, under either scheme. A domain is a bare `http` or `https` origin: a path, a query, a username or password, a wildcard or a trailing dot is refused.
  - A refused app answers `409` with the reason as `error`: `domain_taken`, `domain_reserved`, `slug_taken`, `courses_taken` or `community_taken`.
  - `POST /api/organizations` and `POST /api/platform/organizations` generate the slug from the name when none is sent.
  - A password reset link and a sign-in link that return to an app's domain open at that domain under `/api`, so a sign-in link's cookie belongs to the domain the person lands on.
  - The password reset, password changed and sign-in link emails are sent with the organization and the app they were asked for on.
  - Email templates receive the organization (`id`, `name`, `slug`, `metadata`), its `courseApp` and `communityApp`, the `requestedApp` of a sign-in email, and the `recipient` (`email`, and the `id`, `firstName` and `lastName` of the person who has that address).
  - The event calendar file leaves the event page link out when no app serves the community.
  - An emailed invite for a role with no permissions is a `409` when it names no domain and the organization has no app that serves courses.
  - A session of a person who is no longer in its organization answers `401` on every organization route, where it answered `403`. The bundled student app signs that session out and shows the sign-in page.
  - The bundled student app's password reset and sign-in link pages name the organization in the tab title.
  - The admin's Settings → Apps lists, creates, changes and deletes apps. A refused save shows why on the field, and resending an invite or adding a student shows the API's reason when it is refused.
  - The API does not start when `ADMIN_APP_URL` or `BETTER_AUTH_URL` is not an `http` or `https` address.

  Breaking:

  - `PLATFORM_HOST` (`Config.platformHost`) is removed, and creating an organization no longer creates its first host. Create the organization's app with `POST /api/apps`.
  - `CLIENT_ORIGIN` no longer lists the student app's origin by default (`http://localhost:8001` only). Remove a frontend's origin from it before making that origin an app's domain.
  - `hosts` leaves the organization, platform and MCP organization payloads, and `PATCH /api/organizations` no longer takes it. Manage apps under `/api/apps`.
  - `createInvite` and `resendInvite` take `domain` in place of `host`, as do the MCP tools `invite_person` and `resend_invite`; `update_organization` loses `hosts`. A request that still sends `hosts` or `host` is answered as before, with the field ignored.
  - `OrganizationService.createOrganization` and `updateOrganization` no longer return `hosts`, `createOrganization` takes `{ name, slug? }`, and `PlatformOrganizationDetails` loses `hosts`.
  - The connected app routes move from `/api/access/apps` to `/api/access/connected-apps`; the `ApiKeys` port's `listApps` and `revokeApp` become `listConnectedApps` and `revokeConnectedApp`.
  - `TemplateContext.hosts` is replaced by `organization`, `courseApp`, `communityApp`, `requestedApp` and `recipient`. `Mailer` takes `MailerSources` in place of a hosts function, and `Mailer.send` takes the app id as its fifth argument.
  - `OrgHostSettings`, `OrgHostSettingsParams`, `OrgHostIndex` and `DrizzleOrgHostIndex` are removed, with the `Hosts` type and the `hostSchema` and `hostsSchema` schemas; `domainSchema` validates an app's domain. `OrganizationServiceParams` loses `hosts`, and `MemberReportServiceParams.hosts` is replaced by `apps`.
  - `OrganizationService` loses `isOrgHost`, `isHostOfPerson` and `getOrgUsersForUser`, and gains `appOfPerson`, `sessionOrganization`, `acceptsSession`, `acceptsSwitch` and `linkDomain`. `OrganizationServiceParams` takes `apps`, the `OrgApps`, and `IdentityServiceImpl` takes `sessions`. `UpdateOrganizationInput` loses `hosts`.
  - The sign-in adapter's `orgHosts` option (`OrgHosts`) is renamed `appDomains` (`AppDomains`), and its `hasFor` is replaced by `linkDomain`, which says whether a sign-in or reset link is sent and at which domain it is written.
  - The sign-in adapter's `beforeCreateSession`, `sendResetPassword`, `onPasswordReset` and `sendMagicLink` hooks receive the domains the request names (`{ domains }`) as their second argument.
  - Migration `0023_apps` creates the `apps` table and drops the two host indexes on `settings`. An organization created before it has no app until one is created.

### Patch Changes

- Updated dependencies [[`ad97bb3`](https://github.com/mdwt/headless-lms/commit/ad97bb337be2f7c09c49f0888ca44fdaaeb62834)]:
  - @headless-lms/core@0.12.0

## 0.7.0

### Minor Changes

- [#38](https://github.com/mdwt/headless-lms/pull/38) [`0a1d250`](https://github.com/mdwt/headless-lms/commit/0a1d250f710ac697f07d93b346350363f89316ed) Thanks [@mdwt](https://github.com/mdwt)! - People can sign in from a page on any organization's host. An origin that is one of an organization's `hosts` is trusted beside the origins in `CLIENT_ORIGIN`, and a change of hosts applies from the next request, without a restart. A password reset link or magic link that returns to an organization's host is sent only to a person who is active in that organization.

  The session cookie is host-only when `AUTH_COOKIE_DOMAIN` is unset: it carries no `Domain` and belongs to whichever host served the request, so the API can be served on each organization's own domain under `/api`. Set `AUTH_COOKIE_DOMAIN` to a parent domain (`.example.com`) to share the cookie across its subdomains.

  Breaking: with `AUTH_COOKIE_DOMAIN` unset the cookie no longer carries the API's host as its `Domain`, so it is no longer sent to subdomains of the API's host. `OrgHostSettings` takes an `index` (`OrgHostIndex`; `DrizzleOrgHostIndex` in the database adapter), and a migration adds two indexes on `settings`. `OrganizationService` gains `isOrgHost` and `isHostOfPerson`, and `CreateAuthOptions` takes an optional `orgHosts`.

### Patch Changes

- Updated dependencies [[`0a1d250`](https://github.com/mdwt/headless-lms/commit/0a1d250f710ac697f07d93b346350363f89316ed)]:
  - @headless-lms/core@0.11.0

## 0.6.4

### Patch Changes

- Updated dependencies [[`b57078e`](https://github.com/mdwt/headless-lms/commit/b57078e0299aeee8f796f9170f6b9155720debb5), [`8a4f692`](https://github.com/mdwt/headless-lms/commit/8a4f69250aa9535954e5b724985169826b7b137e)]:
  - @headless-lms/core@0.10.0

## 0.6.3

### Patch Changes

- [#24](https://github.com/mdwt/headless-lms/pull/24) [`9f13ac2`](https://github.com/mdwt/headless-lms/commit/9f13ac23d37a814749be2599dd703f4b3260003e) Thanks [@mdwt](https://github.com/mdwt)! - The students list returns each student's real average progress: the mean, over the courses they can open, of the share of published activities they completed, the same figure as the student's own analytics. It was always 0, and sorting by it did nothing. Sorting by last active puts students who were never active after the active ones, in either direction.

- Updated dependencies [[`e6ea327`](https://github.com/mdwt/headless-lms/commit/e6ea327d00ed2d84411bbc882dbf51f3fed33f68), [`41766f7`](https://github.com/mdwt/headless-lms/commit/41766f7e66c9614857855e832d05082d7b1bdea7), [`932f883`](https://github.com/mdwt/headless-lms/commit/932f883c8a287e349083d2849a5ccc20a007e141), [`c9a3c48`](https://github.com/mdwt/headless-lms/commit/c9a3c48a547aad25b57d5602da63fb2c35ba3d6a), [`eb3ab88`](https://github.com/mdwt/headless-lms/commit/eb3ab88e7e294d035640c5a7cd55edd3bbfeb24d)]:
  - @headless-lms/core@0.9.0

## 0.6.2

### Patch Changes

- Updated dependencies [[`ca0f1da`](https://github.com/mdwt/headless-lms/commit/ca0f1da6ce3f92f2cfd0ec02d63df006f8dd0ac8)]:
  - @headless-lms/core@0.8.0

## 0.6.1

### Patch Changes

- Updated dependencies [[`09803d1`](https://github.com/mdwt/headless-lms/commit/09803d113718799a421c6b0c4f5040cf5e5efdd1)]:
  - @headless-lms/core@0.7.0

## 0.6.0

### Minor Changes

- [`0f1c31c`](https://github.com/mdwt/headless-lms/commit/0f1c31c68cfa57059446b3ef5b7665f54d8f4f98) Thanks [@mdwt](https://github.com/mdwt)! - An organization carries `metadata`, key-value strings. `POST /api/platform/organizations` takes optional `metadata` (at most 50 keys, keys up to 40 characters, values up to 500), stores it with the organization and returns it on `organization`. The API key created with the organization is always named `Platform`.

  Breaking changes:

  - `POST /api/platform/organizations` no longer takes `keyName`.
  - `Organization` carries `metadata`, and `OrganizationsRepository` adds `setMetadata`.

- [`6924b0d`](https://github.com/mdwt/headless-lms/commit/6924b0d941ba149e3c7a8ee250e9e487ef8edf1e) Thanks [@mdwt](https://github.com/mdwt)! - A space has an optional cover, background and icon, each a ready image from the media library: `coverAssetId`, `backgroundAssetId` and `iconAssetId` on the space update, `null` to clear one, and `coverUrl`, `backgroundUrl` and `iconUrl` on the space. The images of a space in a published community are public; otherwise they are served through access-checked file links.

### Patch Changes

- Updated dependencies [[`5906dfa`](https://github.com/mdwt/headless-lms/commit/5906dfa2c2ff2f05a913f0e73ec5911af37b06c7), [`0f1c31c`](https://github.com/mdwt/headless-lms/commit/0f1c31c68cfa57059446b3ef5b7665f54d8f4f98), [`6924b0d`](https://github.com/mdwt/headless-lms/commit/6924b0d941ba149e3c7a8ee250e9e487ef8edf1e)]:
  - @headless-lms/core@0.6.0

## 0.5.0

### Minor Changes

- [`28b6239`](https://github.com/mdwt/headless-lms/commit/28b6239a2995088e33f877598e4fa116e54a49d3) Thanks [@mdwt](https://github.com/mdwt)! - Configurable roles and permissions. The fixed roles owner, admin, instructor, moderator and student are replaced by a permission list in code and roles as data: a deployment ships a default set (Owner, Admin, Instructor, Moderator, Member), and an org renames its roles or, through the API, changes them and adds its own. A role is given on the whole org or on one content item (a course or a community); a person's permissions on an item are their org role's plus the role given on that item. Every check is a permission check in a core service method, and nobody can grant a permission they don't hold.

  Breaking changes:

  - Wire: `role` is gone from org users, members, the member viewer, comment authors, directory entries and community members. Views carry `orgRole: { key, name }` and `isOwner`; people in a community carry `team` and `roleName`; the member viewer adds `permissions` and `orgPermissions`; the member community home adds `viewer.permissions`, `opensEverySpace`, `team` and `roleName`. Invites take a `roleKey`. `dmSettings.memberToStaff` and `staffToAnyone` become `memberToTeam` and `teamToAnyone`. `GET /api/access/scopes` becomes `GET /api/access/permissions` and `GET /api/access/permissions/list`. The session no longer carries `activeMemberRole`.
  - New operations for roles and people: list, add, change, reset and delete roles; give and take a role on the org or an item; transfer ownership; cancel and resend invites.
  - Events: `organization.role.created`, `.updated`, `.deleted`, `.assigned`, `.unassigned` and `organization.ownership.transferred` are new. `organization.user.*`, `organization.invite.*` and `organization.student.*` move to version 2 without `role`. Automation filters keyed on `role` no longer match; the "Role assigned" trigger filters on `roleKey`, `contentType` and `contentId`.
  - Notifications: `moderator.assigned` and the `youAreNowAModerator` email become `role.assigned` and `roleAssigned`; the `staff` reason becomes `moderator`. Review notifications go to holders of `communities:moderate` or `courses:moderate` on the item.
  - API keys and connected apps: scopes are permissions from the same list. A key's or token's effective permissions are its scopes intersected with its creator's current permissions. MCP tools take the permission of the core method they call. Webhooks need the read permission of every event they subscribe to.
  - `adapter-auth`: every org user who accepts gets a Better Auth membership whose `role` is `owner` or `participant` and never changes with their roles. The `ApiKeys` port is keyed on org and user ids. Better Auth's organization and API key endpoints that would bypass core are refused over HTTP.
  - `adapter-db`: migration `0017` adds `org_roles` and `role_assignments` and drops `org_users.role`. No data is carried over; development databases are recreated.

- [`4f7fde0`](https://github.com/mdwt/headless-lms/commit/4f7fde0636b5829c477f194334b90f2299576905) Thanks [@mdwt](https://github.com/mdwt)! - Events: a content type with a time, a time zone, a location (a venue with its address, a meeting link, or both), a recording, attached files and settings (`public` or `private`, a capacity, notifications on or off, and replay). Staff create, edit, publish, cancel and delete events through `/api/events` and the MCP event tools; members list, open and register through `/api/member/events`, and get a calendar file per event. Going to an event is a grant: registering, staff adding someone, an API client and the automations Grant access action all call `entitlements.grant`, which holds every event rule, takes a capacity lock and counts the attendees under it. Attendees are notified when they are added or removed, when the event moves or changes place, when it is canceled, and a day and an hour before it starts. The admin overview counts upcoming events, and each event has attendee and analytics reads.

  `entitlements.revoke` takes a person and a content id. `entitlements.ensureGrant` is removed: automations grant through `grant`, so granting again makes a revoked or expired grant active with the new expiry. The service sets a grant's `source` from the caller (`self`, `automation` or `manual`); `GrantEntitlementInput` no longer takes one.

  Domain events carry `metadata.actorId`, renamed from `actorOrgUserId`, and so do the request context and notifications (`actorId`, column `actor_id`).

  `ContainerConfig.databasePool` sizes the API's Postgres pool: `max`, `idleTimeoutMillis` and `connectionTimeoutMillis` (`DATABASE_POOL_MAX`, `DATABASE_POOL_IDLE_TIMEOUT_MS` and `DATABASE_POOL_CONNECTION_TIMEOUT_MS` in the API). Unset values keep pg's defaults.

  Breaking: `actorOrgUserId` is `actorId` in domain event metadata and notifications; `EntitlementsService.ensureGrant` and `EntitlementsRepository.insertIfAbsent` and `setExpiresAt` are removed; the entitlements `SpaceReader` port is `ContentReader`.

- [`5364095`](https://github.com/mdwt/headless-lms/commit/536409507d9d4956027c323fca8fdc5d60f19276) Thanks [@mdwt](https://github.com/mdwt)! - Live chat: every chat change is delivered to the members' open streams on every API instance. A new `PubSub` port carries chat changes between instances; the chat hub on each instance pushes the current state to the streams connected to it over server-sent events. `GET /api/member/communities/:communityId/chats/events` (`streamMemberChatEvents`) streams `ChatLiveEvent`s; access is checked when the stream opens. New reads: one chat (`getMemberChat`), the direct chat with a person (`getMemberDirectChat`) and the unread total (`getMemberChatUnread`); `sendChatTyping` tells the chat you are typing. `listMemberChats` takes `requests`, `ChatListItem` carries the participants' profiles, and a send takes a `clientId` that makes a repeat send return the stored message.

  Marking a chat read, changing a reaction and muting a chat now emit domain events (`discussion.chat.read`, `discussion.message.reactions.changed`, `discussion.chat.muted`) with no public form; a read mark only moves forward. `adapter-db` adds `messages.client_id` with its unique index (migration `0018`).

  Breaking: `ServerConfig` requires `pubsubDatabaseUrl`. The container takes `adapters.pubsub` (a `PubSub` or a factory given the logger) and exposes `container.pubsub` and `container.chatHub`; without one the stream answers 503. The entry point starts both after `listen` and before the outbox relay, as the scaffolded `main.ts` now does.

### Patch Changes

- [`2e99dd4`](https://github.com/mdwt/headless-lms/commit/2e99dd427b59ee7aed21572ebfc12b8039323998) Thanks [@mdwt](https://github.com/mdwt)! - `createDb` takes a logger and listens for errors on its pool. Before this, Postgres terminating an idle pooled connection (a restart, a failover, `pg_terminate_backend`) emitted an `error` event nobody handled, and the API process crashed. It now logs `database connection lost` and the pool replaces the connection; the container passes its logger as `db`.

- [`521a1c1`](https://github.com/mdwt/headless-lms/commit/521a1c11f2785dca67cb5c5b55a905ce4d3efcde) Thanks [@mdwt](https://github.com/mdwt)! - `DrizzleOutboxStore.fetchBatch` claims the messages it returns for `OUTBOX_CLAIM_MS` (60 s), so with several API instances each event is dispatched by one relay instead of by every relay polling at the time. A relay that stops mid-batch leaves its messages to the others once the claim lapses.

- Updated dependencies [[`b1e591a`](https://github.com/mdwt/headless-lms/commit/b1e591aec98dd633713f55ee99f424853ea3bd41), [`28b6239`](https://github.com/mdwt/headless-lms/commit/28b6239a2995088e33f877598e4fa116e54a49d3), [`d902c10`](https://github.com/mdwt/headless-lms/commit/d902c1070ca1603a35ef0b525ba0c7899034abec), [`4f7fde0`](https://github.com/mdwt/headless-lms/commit/4f7fde0636b5829c477f194334b90f2299576905), [`5364095`](https://github.com/mdwt/headless-lms/commit/536409507d9d4956027c323fca8fdc5d60f19276), [`2a80581`](https://github.com/mdwt/headless-lms/commit/2a805817f266f5fd61b949f842622941b6262927), [`86a39a0`](https://github.com/mdwt/headless-lms/commit/86a39a04c887fddd787cb700bd40c2f9368907d6), [`96a06eb`](https://github.com/mdwt/headless-lms/commit/96a06eb1fd501da91f2324bedbb57ed3d3c4e866)]:
  - @headless-lms/core@0.5.0

## 0.4.0

### Minor Changes

- [`f9faa8f`](https://github.com/mdwt/headless-lms/commit/f9faa8fb287da9c3c8d8f50194155430d63e8516) Thanks [@mdwt](https://github.com/mdwt)! - Notification subsystem: notification types and recipient rules in code, community and org notification categories, member settings per category, channel and space, push devices, follows and mutes as subscriptions, mentions, reaction and edit events, debounced chat notifications, community digests on their own schedule, and a filtered notification list with unread counts. Timed product work (scheduled posts, grant expiry, digests, the upload sweep) runs as jobs on a new `Scheduler` port.

  Breaking: nothing is seeded for a new org or community, and the seeded automations, the `notify` action and the automation `source` are gone; `GET`/`PUT /api/member/notification-preferences`, the post follow routes and the chat mute routes are removed in favour of notification settings and subscriptions; a `workflows` adapter must implement `Scheduler` beside `AutomationEngine`. The scaffolded `main.ts` starts the outbox relay and the engine after `listen`.

### Patch Changes

- Updated dependencies [[`f9faa8f`](https://github.com/mdwt/headless-lms/commit/f9faa8fb287da9c3c8d8f50194155430d63e8516)]:
  - @headless-lms/core@0.4.0

## 0.3.0

### Minor Changes

- Communities with spaces, posts, chats, moderation and member profiles; an MCP server with OAuth sign-in, connected apps and scoped API keys; access-checked proxy URLs for every file; per-person notification preferences; one API error envelope and request limits; security hardening across automations, auth and webhooks. Breaking: an organization no longer edits a person's name or email.

### Patch Changes

- Updated dependencies []:
  - @headless-lms/core@0.3.0

## 0.2.0

### Minor Changes

- [`0ac4296`](https://github.com/mdwt/headless-lms/commit/0ac429661b55b308d60572445927036d398b522f) Thanks [@mdwt](https://github.com/mdwt)! - Bundles, webhook automations, course and student analytics, admin forgot-password, human-friendly automation trigger labels and self-signup externalId linking, plus API spec and content settings fixes.

### Patch Changes

- Updated dependencies [[`0ac4296`](https://github.com/mdwt/headless-lms/commit/0ac429661b55b308d60572445927036d398b522f)]:
  - @headless-lms/core@0.2.0

## 0.1.0

### Minor Changes

- 0f137b9: Initial public release

### Patch Changes

- Updated dependencies [0f137b9]
  - @headless-lms/core@0.1.0
