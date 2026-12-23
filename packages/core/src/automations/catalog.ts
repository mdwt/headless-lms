// The code-owned catalogs `availableActions()` and `availableTriggers()`
// serve: built-in action definitions and the domain event types automations
// may react to.
import type { z } from 'zod';
import type { EmailTemplateId } from '../types/index.js';
import { assetEvents } from '../assets/index.js';
import { contentEvents } from '../content/index.js';
import { discussionEvents } from '../discussion/index.js';
import { entitlementEvents } from '../entitlements/index.js';
import { identityEvents } from '../identity/index.js';
import { integrationEvents } from '../integrations/index.js';
import { organizationEvents } from '../organizations/index.js';
import { progressEvents } from '../progress/index.js';
import type { AvailableActions, AvailableTriggers } from './types.js';

/** Every EmailTemplateId — a missing key here is a compile error, kept exhaustive by construction. */
export const ALL_EMAIL_TEMPLATE_IDS: Record<EmailTemplateId, true> = {
  magicLink: true,
  studentInvite: true,
  memberInvite: true,
  passwordReset: true,
  passwordChanged: true,
  accessGranted: true,
  accessRevoked: true,
  courseCompleted: true,
  welcomeToCommunity: true,
  membershipEndingSoon: true,
  membershipEnded: true,
  newPostInSpace: true,
  yourPostWasPublished: true,
  yourPostWasRemoved: true,
  newCommentOnPost: true,
  replyToYourComment: true,
  yourCommentWasRemoved: true,
  requestApproved: true,
  requestDeclined: true,
  invitedToSpace: true,
  messageRequest: true,
  newMessage: true,
  addedToGroupChat: true,
  roleAssigned: true,
  digest: true,
  postAwaitingReview: true,
  joinRequest: true,
  somethingWasFlagged: true,
  messageWasFlagged: true,
  postReacted: true,
  commentReacted: true,
  mention: true,
  messageReacted: true,
  courseActivityAdded: true,
  activityCommentCreated: true,
  activityCommentRemoved: true,
  activityCommentReacted: true,
  activityCommentFlagged: true,
  activityMention: true,
  eventGranted: true,
  eventStartingSoon: true,
  eventChanged: true,
  eventCanceled: true,
  eventRevoked: true,
};

export const DELIVER_WEBHOOK_ACTION = 'deliverWebhook';

export function catalogActions(): AvailableActions {
  return [
    {
      type: 'sendEmail',
      description: 'Send a transactional email using a built-in template.',
      inputSchema: {
        type: 'object',
        required: ['template'],
        properties: {
          template: { enum: Object.keys(ALL_EMAIL_TEMPLATE_IDS) },
        },
      },
      source: 'system',
    },
    {
      type: 'grantAccess',
      description: 'Grant a content item or bundle to the person on the event.',
      inputSchema: {
        type: 'object',
        properties: {
          contentId: { type: 'string' },
          bundleId: { type: 'string' },
          expiresInDays: { type: 'number' },
        },
      },
      source: 'system',
    },
  ];
}

interface CatalogTrigger {
  readonly event: { readonly type: string; readonly publicData: z.ZodType };
  readonly label: string;
  readonly category: string;
  readonly description: string;
}

const TRIGGERS: CatalogTrigger[] = [
  {
    event: identityEvents.userCreated,
    label: 'User created',
    category: 'Users',
    description: 'a user was created',
  },
  {
    event: identityEvents.userUpdated,
    label: 'User updated',
    category: 'Users',
    description: 'a user was updated',
  },
  {
    event: identityEvents.profileUpdated,
    label: 'Profile updated',
    category: 'Users',
    description: "a person changed their profile's display name, headline, bio, photo or fields",
  },
  {
    event: organizationEvents.organizationCreated,
    label: 'Organization created',
    category: 'Organization',
    description: 'an organization was created',
  },
  {
    event: organizationEvents.organizationUpdated,
    label: 'Organization updated',
    category: 'Organization',
    description: 'an organization was updated',
  },
  {
    event: organizationEvents.organizationDeleted,
    label: 'Organization deleted',
    category: 'Organization',
    description: 'an organization was deleted',
  },
  {
    event: organizationEvents.orgUserLinked,
    label: 'Member joined',
    category: 'Organization',
    description: 'a user was linked to an organization',
  },
  {
    event: organizationEvents.orgUserDeleted,
    label: 'Member removed',
    category: 'Organization',
    description: 'a user was removed from an organization',
  },
  {
    event: organizationEvents.orgUserUpdated,
    label: 'Member updated',
    category: 'Organization',
    description: 'an organization member was updated',
  },
  {
    event: organizationEvents.roleAssigned,
    label: 'Role assigned',
    category: 'Organization',
    description: 'a person was given a role on the organization or on a content item',
  },
  {
    event: organizationEvents.roleUnassigned,
    label: 'Role removed',
    category: 'Organization',
    description: 'a role was removed from a person on a content item',
  },
  {
    event: organizationEvents.roleCreated,
    label: 'Role created',
    category: 'Organization',
    description: 'the organization added a role',
  },
  {
    event: organizationEvents.roleUpdated,
    label: 'Role updated',
    category: 'Organization',
    description: 'a role was renamed, changed or reset',
  },
  {
    event: organizationEvents.roleDeleted,
    label: 'Role deleted',
    category: 'Organization',
    description: 'the organization deleted a role it added',
  },
  {
    event: organizationEvents.ownershipTransferred,
    label: 'Ownership transferred',
    category: 'Organization',
    description: 'ownership of the organization moved to another person',
  },
  {
    event: organizationEvents.inviteCreated,
    label: 'Invite sent',
    category: 'Organization',
    description: 'an invite was created or re-issued',
  },
  {
    event: organizationEvents.inviteUpdated,
    label: 'Invite resent',
    category: 'Organization',
    description: 'an invite was sent again with a new link',
  },
  {
    event: organizationEvents.inviteAccepted,
    label: 'Invite accepted',
    category: 'Organization',
    description: 'an invite was accepted',
  },
  {
    event: organizationEvents.appCreated,
    label: 'App created',
    category: 'Organization',
    description: 'the organization added an app',
  },
  {
    event: organizationEvents.appUpdated,
    label: 'App updated',
    category: 'Organization',
    description: "an app's name, slug, domain or what it serves changed",
  },
  {
    event: organizationEvents.appDeleted,
    label: 'App deleted',
    category: 'Organization',
    description: 'the organization deleted an app',
  },
  {
    event: organizationEvents.studentCreated,
    label: 'Student created',
    category: 'Students',
    description: 'a student was created',
  },
  {
    event: organizationEvents.studentDeleted,
    label: 'Student deleted',
    category: 'Students',
    description: 'a student was deleted',
  },
  {
    event: organizationEvents.studentLinked,
    label: 'Student linked to account',
    category: 'Students',
    description: 'a pending student was linked to an auth account',
  },
  {
    event: contentEvents.courseCreated,
    label: 'Course created',
    category: 'Courses',
    description: 'a course was created',
  },
  {
    event: contentEvents.courseUpdated,
    label: 'Course updated',
    category: 'Courses',
    description: 'a course was updated',
  },
  {
    event: contentEvents.courseDeleted,
    label: 'Course deleted',
    category: 'Courses',
    description: 'a course was deleted',
  },
  {
    event: contentEvents.moduleCreated,
    label: 'Module created',
    category: 'Courses',
    description: 'a course module was created',
  },
  {
    event: contentEvents.moduleUpdated,
    label: 'Module updated',
    category: 'Courses',
    description: 'a course module was updated',
  },
  {
    event: contentEvents.moduleDeleted,
    label: 'Module deleted',
    category: 'Courses',
    description: 'a course module was deleted',
  },
  {
    event: contentEvents.modulesReordered,
    label: 'Modules reordered',
    category: 'Courses',
    description: 'course modules were reordered',
  },
  {
    event: contentEvents.activityCreated,
    label: 'Activity created',
    category: 'Courses',
    description: 'a course activity was created',
  },
  {
    event: contentEvents.activityUpdated,
    label: 'Activity updated',
    category: 'Courses',
    description: 'a course activity was updated',
  },
  {
    event: contentEvents.activityDeleted,
    label: 'Activity deleted',
    category: 'Courses',
    description: 'a course activity was deleted',
  },
  {
    event: contentEvents.activityPublished,
    label: 'Activity published',
    category: 'Courses',
    description: 'an activity of a published course was published',
  },
  {
    event: contentEvents.activitiesReordered,
    label: 'Activities reordered',
    category: 'Courses',
    description: 'course activities were reordered',
  },
  {
    event: contentEvents.downloadCreated,
    label: 'Download created',
    category: 'Downloads',
    description: 'a download was created',
  },
  {
    event: contentEvents.downloadUpdated,
    label: 'Download updated',
    category: 'Downloads',
    description: 'a download was updated',
  },
  {
    event: contentEvents.downloadDeleted,
    label: 'Download deleted',
    category: 'Downloads',
    description: 'a download was deleted',
  },
  {
    event: contentEvents.downloadAssetAdded,
    label: 'Download file added',
    category: 'Downloads',
    description: 'a download asset was added',
  },
  {
    event: contentEvents.downloadAssetRemoved,
    label: 'Download file removed',
    category: 'Downloads',
    description: 'a download asset was removed',
  },
  {
    event: contentEvents.downloadAssetRenamed,
    label: 'Download file renamed',
    category: 'Downloads',
    description: 'a download asset was renamed',
  },
  {
    event: contentEvents.downloadAssetsReordered,
    label: 'Download files reordered',
    category: 'Downloads',
    description: 'download assets were reordered',
  },
  {
    event: contentEvents.eventCreated,
    label: 'Event created',
    category: 'Events',
    description: 'an event was created',
  },
  {
    event: contentEvents.eventUpdated,
    label: 'Event updated',
    category: 'Events',
    description: 'an event was updated, published, unpublished or canceled',
  },
  {
    event: contentEvents.eventDeleted,
    label: 'Event deleted',
    category: 'Events',
    description: 'an event was deleted',
  },
  {
    event: contentEvents.eventAssetAdded,
    label: 'Event file added',
    category: 'Events',
    description: 'a file was attached to an event',
  },
  {
    event: contentEvents.eventAssetRemoved,
    label: 'Event file removed',
    category: 'Events',
    description: 'a file was taken off an event',
  },
  {
    event: contentEvents.eventAssetRenamed,
    label: 'Event file renamed',
    category: 'Events',
    description: "an event file's display name changed",
  },
  {
    event: contentEvents.eventAssetsReordered,
    label: 'Event files reordered',
    category: 'Events',
    description: "an event's files were put in another order",
  },
  {
    event: contentEvents.eventStartingSoon,
    label: 'Event starting soon',
    category: 'Events',
    description: 'an event starts in 1 day or in 1 hour',
  },
  {
    event: contentEvents.communityCreated,
    label: 'Community created',
    category: 'Communities',
    description: 'a community was created',
  },
  {
    event: contentEvents.communityUpdated,
    label: 'Community updated',
    category: 'Communities',
    description: 'a community was updated',
  },
  {
    event: contentEvents.communityDeleted,
    label: 'Community deleted',
    category: 'Communities',
    description: 'a community was deleted',
  },
  {
    event: contentEvents.spaceCreated,
    label: 'Space created',
    category: 'Communities',
    description: 'a space was created',
  },
  {
    event: contentEvents.spaceUpdated,
    label: 'Space updated',
    category: 'Communities',
    description: 'a space was updated',
  },
  {
    event: contentEvents.spaceDeleted,
    label: 'Space deleted',
    category: 'Communities',
    description: 'a space was deleted',
  },
  {
    event: contentEvents.spacesReordered,
    label: 'Spaces reordered',
    category: 'Communities',
    description: 'spaces were reordered',
  },
  {
    event: entitlementEvents.entitlementCreated,
    label: 'Access granted',
    category: 'Access',
    description: 'a student was granted access to content',
  },
  {
    event: entitlementEvents.entitlementUpdated,
    label: 'Access updated',
    category: 'Access',
    description: "an entitlement's status or expiry changed",
  },
  {
    event: entitlementEvents.entitlementDeleted,
    label: 'Access revoked',
    category: 'Access',
    description: "a student's access to content was revoked",
  },
  {
    event: entitlementEvents.entitlementExpired,
    label: 'Access expired',
    category: 'Access',
    description: 'an entitlement passed its expiry',
  },
  {
    event: entitlementEvents.entitlementEndingSoon,
    label: 'Access ending soon',
    category: 'Access',
    description: 'an entitlement expires within a week',
  },
  {
    event: entitlementEvents.spaceMemberCreated,
    label: 'Space member created',
    category: 'Access',
    description: 'a person was added to a space',
  },
  {
    event: entitlementEvents.spaceMemberUpdated,
    label: 'Space member updated',
    category: 'Access',
    description: 'a space membership changed',
  },
  {
    event: entitlementEvents.spaceMemberDeleted,
    label: 'Space member removed',
    category: 'Access',
    description: 'a space membership was removed',
  },
  {
    event: progressEvents.progressStarted,
    label: 'Progress started',
    category: 'Progress',
    description: 'a student started a progress record',
  },
  {
    event: progressEvents.progressCompleted,
    label: 'Progress completed',
    category: 'Progress',
    description: 'a student completed a progress record',
  },
  {
    event: progressEvents.videoStarted,
    label: 'Video started',
    category: 'Progress',
    description: 'a student started a video in an activity',
  },
  {
    event: progressEvents.videoWatched,
    label: 'Video watched',
    category: 'Progress',
    description: 'a student watched more of a video, at most once a minute',
  },
  {
    event: progressEvents.videoFinished,
    label: 'Video finished',
    category: 'Progress',
    description: 'a student reached the end of a video for the first time',
  },
  {
    event: integrationEvents.connectionCreated,
    label: 'Integration connected',
    category: 'Integrations',
    description: 'an integration connection was established',
  },
  {
    event: integrationEvents.connectionUpdated,
    label: 'Integration updated',
    category: 'Integrations',
    description: 'an integration connection changed',
  },
  {
    event: integrationEvents.connectionRemoved,
    label: 'Integration disconnected',
    category: 'Integrations',
    description: 'an integration connection was removed',
  },
  {
    event: discussionEvents.commentCreated,
    label: 'Comment created',
    category: 'Discussion',
    description: 'a comment was created',
  },
  {
    event: discussionEvents.commentPublished,
    label: 'Comment published',
    category: 'Discussion',
    description: 'a comment was published',
  },
  {
    event: discussionEvents.commentUpdated,
    label: 'Comment updated',
    category: 'Discussion',
    description: 'a comment was edited',
  },
  {
    event: discussionEvents.commentReactionAdded,
    label: 'Comment reaction added',
    category: 'Discussion',
    description: 'a person reacted to a comment for the first time',
  },
  {
    event: discussionEvents.commentRemoved,
    label: 'Comment removed',
    category: 'Discussion',
    description: 'a comment was removed',
  },
  {
    event: discussionEvents.commentRestored,
    label: 'Comment restored',
    category: 'Discussion',
    description: 'a removed comment was restored',
  },
  {
    event: discussionEvents.commentReported,
    label: 'Comment reported',
    category: 'Discussion',
    description: 'a comment was reported',
  },
  {
    event: discussionEvents.commentFlagsResolved,
    label: 'Comment reports resolved',
    category: 'Discussion',
    description: "a moderator resolved a comment's open reports",
  },
  {
    event: discussionEvents.postCreated,
    label: 'Post created',
    category: 'Discussion',
    description: 'a post was created',
  },
  {
    event: discussionEvents.postUpdated,
    label: 'Post updated',
    category: 'Discussion',
    description: 'a post was updated',
  },
  {
    event: discussionEvents.postPublished,
    label: 'Post published',
    category: 'Discussion',
    description: 'a post was published',
  },
  {
    event: discussionEvents.postReactionAdded,
    label: 'Post reaction added',
    category: 'Discussion',
    description: 'a person reacted to a post for the first time',
  },
  {
    event: discussionEvents.postRemoved,
    label: 'Post removed',
    category: 'Discussion',
    description: 'a post was removed',
  },
  {
    event: discussionEvents.postReported,
    label: 'Post reported',
    category: 'Discussion',
    description: 'a post was reported',
  },
  {
    event: discussionEvents.postFlagsResolved,
    label: 'Post reports resolved',
    category: 'Discussion',
    description: "a moderator resolved a post's open reports",
  },
  {
    event: discussionEvents.chatCreated,
    label: 'Chat created',
    category: 'Discussion',
    description: 'a chat was created',
  },
  {
    event: discussionEvents.chatUpdated,
    label: 'Chat updated',
    category: 'Discussion',
    description: 'a chat was updated',
  },
  {
    event: discussionEvents.chatParticipantAdded,
    label: 'Chat participant added',
    category: 'Discussion',
    description: 'a person was added to a chat',
  },
  {
    event: discussionEvents.messageSent,
    label: 'Message sent',
    category: 'Discussion',
    description: 'a message was sent',
  },
  {
    event: discussionEvents.messageUpdated,
    label: 'Message updated',
    category: 'Discussion',
    description: 'a message was edited',
  },
  {
    event: discussionEvents.messageReactionAdded,
    label: 'Message reaction added',
    category: 'Discussion',
    description: 'a person reacted to a message for the first time',
  },
  {
    event: discussionEvents.messageDeleted,
    label: 'Message deleted',
    category: 'Discussion',
    description: 'a message was deleted',
  },
  {
    event: discussionEvents.messageReported,
    label: 'Message reported',
    category: 'Discussion',
    description: 'a message was reported',
  },
  {
    event: discussionEvents.messageFlagsResolved,
    label: 'Message reports resolved',
    category: 'Discussion',
    description: "a moderator resolved a message's open reports",
  },
  {
    event: discussionEvents.digestDue,
    label: 'Digest due',
    category: 'Discussion',
    description: "a community's digest came due on its schedule",
  },
  {
    event: assetEvents.assetCreated,
    label: 'Upload requested',
    category: 'Assets',
    description: 'an asset upload was requested',
  },
  {
    event: assetEvents.assetProcessing,
    label: 'Video processing',
    category: 'Assets',
    description: 'a video arrived at its host and is being encoded',
  },
  {
    event: assetEvents.assetProcessingProgressed,
    label: 'Video processing progressed',
    category: 'Assets',
    description: 'a video was encoded further',
  },
  {
    event: assetEvents.assetReady,
    label: 'Upload ready',
    category: 'Assets',
    description: 'an asset was confirmed ready',
  },
  {
    event: assetEvents.assetFailed,
    label: 'Video failed',
    category: 'Assets',
    description: 'a video cannot be played',
  },
  {
    event: assetEvents.assetDeleted,
    label: 'Asset deleted',
    category: 'Assets',
    description: 'an asset was deleted',
  },
  {
    event: assetEvents.assetUsageReported,
    label: 'Video usage reported',
    category: 'Assets',
    description: "a day's video usage on one host was reported",
  },
];

export function catalogTriggers(): Omit<AvailableTriggers['triggers'][number], 'emailTemplates'>[] {
  return TRIGGERS.map(({ event, ...trigger }) => ({ type: event.type, ...trigger }));
}

export function publicDataSchema(type: string): z.ZodType | undefined {
  return TRIGGERS.find((trigger) => trigger.event.type === type)?.event.publicData;
}
