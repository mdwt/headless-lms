---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Workflows, webhooks, their runs and a member's notifications are read through the automations queries; the workflow and webhook lists are paged.

**Workflows and webhooks**

- `listAutomations`, `GET /api/automations`: a page of workflows only, each `orgId`, `id`, `name`, `description`, `triggers`, `actions` (each `type`, `input`), `enabled`, `filter`, `createdAt` and `updatedAt`; `kind` is gone from the row and the `kind` filter from the query. Filters: `search` (name, description, triggers and action types), `enabled` and `trigger` (one or more trigger types). Sort keys: `name`, `trigger`, `steps`, `createdAt` and `updatedAt`; `-createdAt` by default.
- `getAutomation`, `GET /api/automations/{automationId}`: one workflow in the shape of a row; a webhook's id answers 404. `createAutomation` and `updateAutomation` return the workflow as `getAutomation` does.
- `listWebhooks`, `GET /api/automations/webhooks`: a page of webhooks, each `orgId`, `id`, `url`, `events`, `description`, `enabled`, `createdAt` and `updatedAt`. Filters: `search` (URL, description and events), `enabled` and `event` (one or more event types). Sort keys: `url`, `events`, `createdAt` and `updatedAt`; `-createdAt` by default.
- `getWebhook`, `GET /api/automations/webhooks/{webhookId}`: the same fields. `createWebhook` returns them with `secret`; `updateWebhook` returns the webhook as `getWebhook` reads it afterwards.

**Runs**

- `listAutomationRuns`, `GET /api/automations/{automationId}/runs`: a page of the runs of one workflow or the deliveries of one webhook. Each row has `orgId`, `id`, `automationId`, `trigger`, `eventId`, `event` (`type`, `version`, `id`, `orgId`, `occurredAt`, `data`, the fields a webhook delivery of that event carries), `status`, `actionResults` (each `index`, `type`, `status`, `error`, `recipients`), `startedAt`, `finishedAt`, `createdAt` and `updatedAt`. Filter `status`; sort keys `startedAt` (latest first by default), `finishedAt` and `status`; `search` is no longer a parameter. Runs of an event the caller may not read are left out, by the same permissions a webhook on that event needs. Runs stay after their automation is deleted, so an unknown id answers an empty page.
- `getAutomationRun`, `GET /api/automations/runs/{runId}`: one run in the shape of a row, 404 for a run the caller may not read.
- `rerunAutomationRun`, `POST /api/automations/runs/{runId}/rerun`, keyed by the run id alone, returns the run as the list reads it after the rerun was dispatched. `createAutomation`, `updateAutomation` and `rerunAutomationRun` answer 403 when the caller lacks the read permission of an event trigger or of the run's event.
- `createAutomation` and `updateAutomation` (and the MCP tools `create_automation` and `update_automation`) answer 400 when a `sendEmail` action names a template that cannot be sent for one of the workflow's triggers, such as `courseCompleted` on `progress.record.completed`; such a workflow was accepted before and every run of it failed. An update is checked against the triggers and actions the workflow ends up with.
- `listAvailableIntegrations`, the action and trigger lists describe each field.

**Notifications**

- `listMemberNotifications`, `GET /api/member/notifications`: each row has `id`, `type`, `scope`, `reasons`, `matchedReason`, `category`, `display`, `community` (`id`, `title`), `space` (`id`, `name`), `actor` (`orgUserId`, `name`, `imageUrl`, `team`, `roleName`; `team` and `roleName` are the person's badge in the notification's community), `subject`, `parent`, `createdAt` and `readAt`. `subject` and `parent` carry `type`, `id`, `title` and `excerpt`, the start of the text for a comment or a message and null for anything else; a comment's `title` is the title of its post or lesson, a message's the chat's name. A notification in a community the caller can no longer open is left out of the rows, `total` and `unreadCount`. `subject`, `parent` and `space` are returned also when the caller can no longer open them; they are null when the item was deleted, for a deleted message, and for a comment or post that is not published unless the caller wrote it or moderates where it is. Filters, paging and the newest-first order are unchanged.
- `getMemberNotification`, `GET /api/member/notifications/{notificationId}`: the same shape; 404 also for a notification in a community the caller can no longer open.
- `getMemberNotificationUnreadCounts`, `GET /api/member/notifications/unread-counts`: `{ org, communities: [{ communityId, unread }] }`, one entry per community the caller can open, ordered by community id, by the same rule as the list, so each count equals the list's `unreadCount` for that community.
- `@headless-lms/core/schemas` exports `automationListItemSchema`, `automationDetailSchema`, `automationsQuerySchema`, `automationSortSchema`, `webhookListItemSchema`, `webhookDetailSchema`, `webhooksQuerySchema`, `webhookSortSchema`, `createdWebhookSchema`, `automationRunListItemSchema`, `automationRunDetailSchema`, `automationRunEventSchema`, `automationRunSortSchema`, `automationRunsQuerySchema`, `automationActionResultSchema`, `notificationListItemSchema`, `notificationDetailSchema`, `notificationItemSchema`, `notificationActorSchema` and `notificationUnreadCountsSchema`, with their types in `@headless-lms/core/types`. `AutomationRunListItem.actionResults` items use `AutomationActionResult`.
