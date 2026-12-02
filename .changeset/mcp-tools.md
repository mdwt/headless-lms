---
"@headless-lms/server": minor
---

Every MCP read tool calls the same query as its route and declares its output. The tools below were added, renamed, reshaped or removed; a tool not named here is unchanged.

**Added**

- `list_people` and `get_person`, with the people list's filters (`search`, `status`, `orgRole`, `team`, `withoutAccessTo`, `sort`) and the person's fields. They replace `list_students`, `list_team` and `list_person_roles`, which are removed. `invite_person` returns the person; `invite_student` is removed.
- `list_role_holders` (was `list_roles_on_content`): paged, each holder with their name, email, photo and `communityMember`.
- `get_overview` (was `get_dashboard`) and `get_person_progress`, which takes `orgUserId` (was `get_student_analytics`).
- `get_download` (was `list_download_files`): the download with its files. `get_community` and `get_space`.
- `list_posts`, `get_post` and `list_flags`, with the filters and fields of their routes. `get_space_moderation_queue`, `get_community_moderation_queue` and `get_message_moderation_queue` are removed: posts awaiting review are `list_posts` with `status=pending`, flagged posts `list_posts` with `flagged=true`, and the open flags on posts, comments and messages `list_flags`, with `type=message` for messages.
- `create_activity_comment`, `create_post_comment`, `approve_comment`, `restore_comment` and `dismiss_comment_flags`, each returning the comment. `publish_comment`, `dismiss_comment_reports`, `reply_to_comment` (create a comment with `parentId`), `dismiss_post_comment_flags`, `remove_post_comment` and `restore_post_comment` are removed; `remove_comment` covers comments on posts.
- `get_automation`, `get_automation_run`, `list_webhooks` and `get_webhook`.
- `list_assets` (was `list_media`), with the asset list's `kind`, `source`, `contentId`, `search` and `sort` (`filename`, `size`, `createdAt`).

**Reshaped**

- `list_courses`, `list_downloads`, `list_bundles`, `list_events`, `list_communities`, `list_access`, `list_comments`, `list_community_members` and `list_space_members` take the filters and sort keys of their routes and return the route's page.
- `list_automations` takes `page`, `pageSize`, `search`, `enabled`, `trigger` and `sort` and returns a page of workflows; webhooks are in `list_webhooks`. `list_automation_runs` takes `status` and `sort`, no `search`. `rerun_automation_run` and `get_automation_run` take `runId` only. The automation and webhook tools take `automationId` and `webhookId`.
- `create_automation` and `update_automation` return the workflow, `update_webhook` the webhook and `rerun_automation_run` the run, each as the matching read returns it.
- `create_course` and `update_course` return the course; `update_course` takes `settings` and `update_course_settings` is removed.
- `list_modules`, `create_module`, `rename_module`, `reorder_modules` and `delete_module` return `{ modules }`, each module with its activities. `rename_module` and `delete_module` take `moduleId` without `courseId`.
- `create_download`, `update_download`, `add_download_file`, `rename_download_file`, `reorder_download_files` and `remove_download_file` return the download with its files. `create_bundle`, `rename_bundle`, `add_bundle_item` and `remove_bundle_item` return the bundle with its items; `list_bundles` returns each bundle's items and `list_bundle_items` is removed.
- `get_event`, `create_event`, `update_event`, `cancel_event`, `add_event_file`, `rename_event_file`, `reorder_event_files` and `remove_event_file` return the event with its files; `list_event_files` is removed. `add_event_attendee` and `remove_event_attendee` are removed: use `grant_access` and `revoke_access` with the event id as `contentId`.
- `create_community` and `update_community` return the community. `update_community` takes `settings`; `update_community_messaging` is removed. `list_spaces` and `reorder_spaces` return `{ spaces }`; `create_space`, `update_space`, `set_space_topics`, `add_space_link`, `remove_space_link` and `reorder_space_links` return the space. `get_space`, `update_space`, `delete_space`, `set_space_topics`, `add_space_link`, `remove_space_link` and `reorder_space_links` take `spaceId` without `communityId`.
- `list_space_members`, `add_space_member`, `invite_space_member`, `approve_space_request`, `decline_space_request` and `remove_space_member` take `spaceId` without `communityId`. `add_space_member`, `invite_space_member`, `approve_space_request` and `remove_space_member` return the placement as `list_space_members` shows it; `decline_space_request` returns nothing.
- `list_roles` takes `grantable`. `set_org_role`, `assign_role` and `unassign_role` return the person. `list_roles`, `get_role`, `create_role`, `update_role` and `reset_role` return the one `holders` count. `update_organization` returns the organization as `getOrganization` reads it.
- `list_access` takes `bundleId`, `expiresBefore` and the grant list's sort keys. `grant_access` and `revoke_access` return the grant as `list_access` lists it. `get_enrollment_trend` takes `days` and an optional `contentId` and returns `{ series }`; `get_course_enrollment_trend` is removed. `list_course_learners`, `list_event_attendees`, `get_course_analytics`, `get_event_analytics` and `get_community_analytics` return the reshaped figures of their routes.
- `list_comments` returns comments in the moderation shape, covers post comments in the communities the caller moderates, and filters on `flagged` and `communityId`.
- `approve_post`, `remove_post`, `restore_post` and `dismiss_post_flags` take `postId` without `communityId` and return the post as `get_post` reads it.
- `lock_chat` and `unlock_chat` take `chatId` only and return nothing. `dismiss_message_flags` takes `messageId` and `resolution` and returns the message.
- `list_apps` returns `{ apps }`; `create_app` and `update_app` return the app.
