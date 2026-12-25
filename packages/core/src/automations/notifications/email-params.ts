import type { ContentType } from '../../types/schemas/content.js';
import type {
  EmailTemplateId,
  EmailTemplateParams,
  JsonValue,
  StoredNotification,
} from '../../shared/ports.js';

const CONTENT_TYPES = ['course', 'download', 'community', 'event', 'bundle'] as const;
const ROLE_TYPES = ['course', 'download', 'community', 'event'] as const;
const EVENT_CHANGES = ['time', 'location', 'time_and_location'] as const;

function isOneOf<T extends string>(
  value: JsonValue | undefined,
  options: readonly T[],
): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value);
}

export function emailParams<K extends EmailTemplateId>(
  template: K,
  notification: StoredNotification,
): EmailTemplateParams[K] {
  const display = notification.display;
  const text = (key: string): string => {
    const value = display[key];
    return typeof value === 'string' ? value : '';
  };
  const idOf = (type: string): string => {
    if (notification.subject?.type === type) {
      return notification.subject.id;
    }
    if (notification.parent?.type === type) {
      return notification.parent.id;
    }
    return text(`${type}Id`);
  };
  const communityId = notification.communityId ?? idOf('community');
  const spaceId = notification.spaceId ?? idOf('space');
  const contentId = (): string => {
    if (notification.subject && isOneOf(notification.subject.type, CONTENT_TYPES)) {
      return notification.subject.id;
    }
    return text('contentId');
  };
  const strings = (key: string): string[] => {
    const value = display[key];
    return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
  };
  const posts = (): EmailTemplateParams['digest']['posts'] => {
    const value = display.posts;
    if (!Array.isArray(value)) {
      return [];
    }
    return value.flatMap((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return [];
      }
      const row = item;
      const commentCount = row.commentCount;
      if (
        typeof row.postId !== 'string' ||
        typeof row.title !== 'string' ||
        typeof row.authorName !== 'string' ||
        typeof row.spaceName !== 'string' ||
        typeof commentCount !== 'number'
      ) {
        return [];
      }
      return [
        {
          postId: row.postId,
          title: row.title,
          authorName: row.authorName,
          spaceName: row.spaceName,
          commentCount,
        },
      ];
    });
  };
  const communities = (): EmailTemplateParams['membershipEnded']['communities'] => {
    const value = display.communities;
    if (!Array.isArray(value)) {
      return [];
    }
    return value.flatMap((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return [];
      }
      if (typeof item.communityId !== 'string' || typeof item.communityTitle !== 'string') {
        return [];
      }
      return [{ communityId: item.communityId, communityTitle: item.communityTitle }];
    });
  };
  const event = (): EmailTemplateParams['eventGranted'] => ({
    eventId: idOf('event'),
    eventTitle: text('eventTitle'),
    startsAt: text('startsAt'),
    endsAt: text('endsAt'),
    timeZone: text('timeZone'),
  });
  const changed = (): EmailTemplateParams['eventChanged']['changed'] => {
    const value = display.changed;
    if (isOneOf(value, EVENT_CHANGES)) {
      return value;
    }
    throw new Error('eventChanged is missing changed');
  };
  const grantedType = (): ContentType | 'bundle' => {
    const value = display.contentType;
    if (isOneOf(value, CONTENT_TYPES)) {
      return value;
    }
    throw new Error('accessGranted is missing contentType');
  };
  const roleType = (): ContentType | null => {
    const value = display.contentType;
    return isOneOf(value, ROLE_TYPES) ? value : null;
  };
  const roleContentId = (): string | null => {
    const value = display.contentId;
    return typeof value === 'string' ? value : null;
  };
  const commentOnPost = () => ({
    postTitle: text('postTitle'),
    commenterName: text('commenterName'),
    excerpt: text('excerpt'),
    commentId: idOf('comment'),
    postId: idOf('post'),
    communityId,
  });
  const unused = (): never => {
    throw new Error(`${template} is not a notification email`);
  };
  const makers: { [P in EmailTemplateId]: () => EmailTemplateParams[P] } = {
    magicLink: unused,
    studentInvite: unused,
    memberInvite: unused,
    passwordReset: unused,
    passwordChanged: unused,
    accessGranted: () => ({
      contentTitle: text('contentTitle'),
      contentId: contentId(),
      contentType: grantedType(),
    }),
    accessRevoked: () => ({ contentTitle: text('contentTitle') }),
    courseCompleted: () => ({ courseTitle: text('courseTitle') }),
    welcomeToCommunity: () => ({
      communityTitle: text('communityTitle'),
      communityId,
      spaceNames: strings('spaceNames'),
    }),
    membershipEndingSoon: () => ({
      communityTitle: text('communityTitle'),
      communityId,
      expiresAt: text('expiresAt'),
    }),
    membershipEnded: () => ({ communities: communities() }),
    newPostInSpace: () => ({
      spaceName: text('spaceName'),
      postTitle: text('postTitle'),
      authorName: text('authorName'),
      excerpt: text('excerpt'),
      postId: idOf('post'),
      communityId,
    }),
    yourPostWasPublished: () => ({
      postTitle: text('postTitle'),
      spaceName: text('spaceName'),
      postId: idOf('post'),
      communityId,
    }),
    yourPostWasRemoved: () => ({
      postTitle: text('postTitle'),
      spaceName: text('spaceName'),
      spaceId,
      communityId,
    }),
    newCommentOnPost: commentOnPost,
    replyToYourComment: commentOnPost,
    yourCommentWasRemoved: () => ({
      postTitle: text('postTitle'),
      postId: idOf('post'),
      communityId,
    }),
    requestApproved: () => ({ spaceName: text('spaceName'), spaceId, communityId }),
    requestDeclined: () => ({ spaceName: text('spaceName'), communityId }),
    invitedToSpace: () => ({
      communityName: text('communityName'),
      spaceName: text('spaceName'),
      inviterName: text('inviterName'),
      spaceId,
      communityId,
    }),
    messageRequest: () => ({
      senderName: text('senderName'),
      excerpt: text('excerpt'),
      chatId: idOf('chat'),
      communityId,
    }),
    newMessage: () => ({
      senderName: text('senderName'),
      chatTitle: text('chatTitle'),
      excerpt: text('excerpt'),
      chatId: idOf('chat'),
      communityId,
    }),
    addedToGroupChat: () => ({
      adderName: text('adderName'),
      participantNames: strings('participantNames'),
      chatId: idOf('chat'),
      communityId,
    }),
    roleAssigned: () => ({
      roleName: text('roleName'),
      place: text('place'),
      contentId: roleContentId(),
      contentType: roleType(),
    }),
    digest: () => ({
      communityTitle: text('communityTitle'),
      communityId,
      from: text('from'),
      to: text('to'),
      posts: posts(),
    }),
    postAwaitingReview: () => ({
      spaceName: text('spaceName'),
      postTitle: text('postTitle'),
      authorName: text('authorName'),
      spaceId,
      communityId,
    }),
    joinRequest: () => ({
      spaceName: text('spaceName'),
      memberName: text('memberName'),
      seatsLeft: text('seatsLeft'),
      spaceId,
      communityId,
    }),
    somethingWasFlagged: () => ({
      spaceName: text('spaceName'),
      excerpt: text('excerpt'),
      reason: text('reason'),
      spaceId,
      communityId,
    }),
    messageWasFlagged: () => ({ reason: text('reason'), communityId }),
    postReacted: () => ({
      postTitle: text('postTitle'),
      reactorName: text('reactorName'),
      reaction: text('reaction'),
      postId: idOf('post'),
      communityId,
    }),
    commentReacted: () => ({
      postTitle: text('postTitle'),
      excerpt: text('excerpt'),
      reactorName: text('reactorName'),
      reaction: text('reaction'),
      commentId: idOf('comment'),
      postId: idOf('post'),
      communityId,
    }),
    mention: () => {
      const shared = {
        authorName: text('authorName'),
        excerpt: text('excerpt'),
        communityId,
      };
      if (notification.subject?.type === 'chat' || notification.parent?.type === 'chat') {
        return { ...shared, chatTitle: text('chatTitle'), chatId: idOf('chat') };
      }
      const commentId = idOf('comment');
      return commentId
        ? { ...shared, postTitle: text('postTitle'), postId: idOf('post'), commentId }
        : { ...shared, postTitle: text('postTitle'), postId: idOf('post') };
    },
    messageReacted: () => ({
      excerpt: text('excerpt'),
      reactorName: text('reactorName'),
      reaction: text('reaction'),
      chatId: idOf('chat'),
      communityId,
    }),
    courseActivityAdded: () => ({
      courseTitle: text('courseTitle'),
      moduleTitle: text('moduleTitle'),
      activityTitle: text('activityTitle'),
      courseId: idOf('course'),
      activityId: idOf('activity'),
    }),
    activityCommentCreated: () => ({
      activityTitle: text('activityTitle'),
      courseTitle: text('courseTitle'),
      commenterName: text('commenterName'),
      excerpt: text('excerpt'),
      courseId: idOf('course'),
      activityId: idOf('activity'),
      commentId: idOf('comment'),
    }),
    activityCommentRemoved: () => ({
      activityTitle: text('activityTitle'),
      courseTitle: text('courseTitle'),
      courseId: idOf('course'),
      activityId: idOf('activity'),
    }),
    activityCommentReacted: () => ({
      activityTitle: text('activityTitle'),
      courseTitle: text('courseTitle'),
      excerpt: text('excerpt'),
      reactorName: text('reactorName'),
      reaction: text('reaction'),
      courseId: idOf('course'),
      activityId: idOf('activity'),
      commentId: idOf('comment'),
    }),
    activityCommentFlagged: () => ({
      activityTitle: text('activityTitle'),
      courseTitle: text('courseTitle'),
      excerpt: text('excerpt'),
      reason: text('reason'),
      courseId: idOf('course'),
      activityId: idOf('activity'),
    }),
    activityMention: () => ({
      authorName: text('authorName'),
      excerpt: text('excerpt'),
      activityTitle: text('activityTitle'),
      courseTitle: text('courseTitle'),
      courseId: idOf('course'),
      activityId: idOf('activity'),
    }),
    eventGranted: event,
    eventStartingSoon: () => ({ ...event(), leadText: text('leadText') }),
    eventChanged: () => ({ ...event(), changed: changed() }),
    eventCanceled: event,
    eventRevoked: event,
  };
  return makers[template]();
}
