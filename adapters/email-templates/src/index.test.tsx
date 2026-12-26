import { describe, it, expect } from "vitest";
import type {
  EmailTemplateId,
  EmailTemplateParams,
  TemplateContext,
} from "@headless-lms/core/types";
import { ReactEmailTemplateRenderer } from "./index.js";

const app = (domain: string) => ({ id: "app_1", name: "Acme", slug: "acme", domain });

const CTX: TemplateContext = {
  brandName: "Acme LMS",
  baseUrl: "http://localhost:8001",
  organization: { id: "org_1", name: "Acme", slug: "acme", metadata: {} },
  courseApp: app("http://localhost:8002"),
  communityApp: app("http://localhost:8002"),
  requestedApp: null,
  recipient: { email: "sarah@example.com", id: "usr_1", firstName: "Sarah", lastName: "Lee" },
};

const OUTSIDE: TemplateContext = {
  ...CTX,
  organization: null,
  courseApp: null,
  communityApp: null,
};

const EVENT = {
  eventId: "evn_1",
  eventTitle: "Conversation practice",
  startsAt: "2026-05-12T16:00:00.000Z",
  endsAt: "2026-05-12T17:00:00.000Z",
  timeZone: "Europe/London",
};

const SAMPLE_PARAMS: { [K in EmailTemplateId]: EmailTemplateParams[K] } = {
  magicLink: { url: "http://localhost:8001/magic?token=t" },
  studentInvite: { inviteUrl: "http://localhost:8002/welcome?token=t", studentName: "Sam" },
  memberInvite: {
    inviteUrl: "http://localhost:8001/invite?token=t",
    inviterName: "Ann",
    role: "Admin",
  },
  passwordReset: { resetUrl: "http://localhost:8002/reset?token=t" },
  passwordChanged: {},
  accessGranted: { contentTitle: "Fly Tying 101", contentId: "c1", contentType: "course" },
  accessRevoked: { contentTitle: "Fly Tying 101" },
  courseCompleted: { courseTitle: "Fly Tying 101" },
  welcomeToCommunity: {
    communityTitle: "Founders",
    communityId: "cmy_1",
    spaceNames: ["Announcements"],
  },
  membershipEndingSoon: {
    communityTitle: "Founders",
    communityId: "cmy_1",
    expiresAt: "2026-10-28T00:00:00.000Z",
  },
  membershipEnded: { communities: [{ communityId: "cmy_1", communityTitle: "Founders" }] },
  newPostInSpace: {
    spaceName: "Announcements",
    postTitle: "Hello",
    authorName: "Ann",
    excerpt: "A short note",
    postId: "pst_1",
    communityId: "cmy_1",
  },
  yourPostWasPublished: {
    postTitle: "Hello",
    spaceName: "Announcements",
    postId: "pst_1",
    communityId: "cmy_1",
  },
  yourPostWasRemoved: {
    postTitle: "Hello",
    spaceName: "Announcements",
    spaceId: "spc_1",
    communityId: "cmy_1",
  },
  newCommentOnPost: {
    postTitle: "Hello",
    commenterName: "Sam",
    excerpt: "Nice",
    commentId: "cmt_1",
    postId: "pst_1",
    communityId: "cmy_1",
  },
  replyToYourComment: {
    postTitle: "Hello",
    commenterName: "Sam",
    excerpt: "Thanks",
    commentId: "cmt_2",
    postId: "pst_1",
    communityId: "cmy_1",
  },
  yourCommentWasRemoved: { postTitle: "Hello", postId: "pst_1", communityId: "cmy_1" },
  requestApproved: { spaceName: "SaaS", spaceId: "spc_1", communityId: "cmy_1" },
  requestDeclined: { spaceName: "SaaS", communityId: "cmy_1" },
  invitedToSpace: {
    communityName: "Founders Club",
    spaceName: "SaaS",
    inviterName: "Ann",
    spaceId: "spc_1",
    communityId: "cmy_1",
  },
  messageRequest: { senderName: "Ann", excerpt: "Hello", chatId: "cht_1", communityId: "cmy_1" },
  newMessage: {
    senderName: "Ann",
    chatTitle: "Group chat",
    excerpt: "Hello",
    chatId: "cht_1",
    communityId: "cmy_1",
  },
  addedToGroupChat: {
    adderName: "Ann",
    participantNames: ["Ann", "Sam"],
    chatId: "cht_1",
    communityId: "cmy_1",
  },
  roleAssigned: {
    roleName: "Moderator",
    place: "of Founders",
    contentId: "cmy_1",
    contentType: "community",
  },
  digest: {
    communityTitle: "Founders",
    communityId: "cmy_1",
    from: "2026-10-29T07:00:00.000Z",
    to: "2026-11-05T07:00:00.000Z",
    posts: [
      {
        postId: "pst_1",
        title: "Welcome, everyone",
        authorName: "Sam",
        spaceName: "Announcements",
        commentCount: 1,
      },
      {
        postId: "pst_2",
        title: "Find a partner",
        authorName: "Ana",
        spaceName: "Speaking partners",
        commentCount: 3,
      },
    ],
  },
  postAwaitingReview: {
    spaceName: "Announcements",
    postTitle: "Hello",
    authorName: "Sam",
    spaceId: "spc_1",
    communityId: "cmy_1",
  },
  joinRequest: {
    spaceName: "SaaS",
    memberName: "Sam",
    seatsLeft: "3",
    spaceId: "spc_1",
    communityId: "cmy_1",
  },
  somethingWasFlagged: {
    spaceName: "Announcements",
    excerpt: "Hello",
    reason: "Spam",
    spaceId: "spc_1",
    communityId: "cmy_1",
  },
  messageWasFlagged: { reason: "Spam", communityId: "cmy_1" },
  postReacted: {
    postTitle: "Hello",
    reactorName: "Sam",
    reaction: "👍",
    postId: "pst_1",
    communityId: "cmy_1",
  },
  commentReacted: {
    postTitle: "Hello",
    excerpt: "Nice",
    reactorName: "Sam",
    reaction: "👍",
    commentId: "cmt_1",
    postId: "pst_1",
    communityId: "cmy_1",
  },
  mention: {
    authorName: "Sam",
    excerpt: "Thanks",
    communityId: "cmy_1",
    postTitle: "Hello",
    postId: "pst_1",
  },
  messageReacted: {
    excerpt: "Hello",
    reactorName: "Sam",
    reaction: "👍",
    chatId: "cht_1",
    communityId: "cmy_1",
  },
  courseActivityAdded: {
    courseTitle: "Fly Tying 101",
    moduleTitle: "Basics",
    activityTitle: "Choosing hooks",
    courseId: "crs_1",
    activityId: "act_1",
  },
  activityCommentCreated: {
    activityTitle: "Choosing hooks",
    courseTitle: "Fly Tying 101",
    commenterName: "Sam",
    excerpt: "Nice",
    courseId: "crs_1",
    activityId: "act_1",
    commentId: "cmt_1",
  },
  activityCommentRemoved: {
    activityTitle: "Choosing hooks",
    courseTitle: "Fly Tying 101",
    courseId: "crs_1",
    activityId: "act_1",
  },
  activityCommentReacted: {
    activityTitle: "Choosing hooks",
    courseTitle: "Fly Tying 101",
    excerpt: "Nice",
    reactorName: "Sam",
    reaction: "👍",
    courseId: "crs_1",
    activityId: "act_1",
    commentId: "cmt_1",
  },
  activityCommentFlagged: {
    activityTitle: "Choosing hooks",
    courseTitle: "Fly Tying 101",
    excerpt: "Hello",
    reason: "Spam",
    courseId: "crs_1",
    activityId: "act_1",
  },
  activityMention: {
    authorName: "Sam",
    excerpt: "Thanks",
    activityTitle: "Choosing hooks",
    courseTitle: "Fly Tying 101",
    courseId: "crs_1",
    activityId: "act_1",
  },
  eventGranted: EVENT,
  eventStartingSoon: { ...EVENT, leadText: "1 hour" },
  eventChanged: { ...EVENT, changed: "time_and_location" },
  eventCanceled: EVENT,
  eventRevoked: EVENT,
};

const ALL_IDS = Object.keys(SAMPLE_PARAMS) as EmailTemplateId[];

describe("ReactEmailTemplateRenderer", () => {
  const renderer = new ReactEmailTemplateRenderer();

  it.each(ALL_IDS)("renders %s with subject, html and text", async (id) => {
    const content = await renderer.render(id, CTX, SAMPLE_PARAMS[id]);
    expect(content.subject.length).toBeGreaterThan(0);
    expect(content.html).toContain("<");
    expect(content.text.length).toBeGreaterThan(0);
  });

  it("writes an ending-soon date as a calendar day", async () => {
    const content = await renderer.render(
      "membershipEndingSoon",
      CTX,
      SAMPLE_PARAMS.membershipEndingSoon,
    );
    expect(content.text).toContain("October 28, 2026");
    expect(content.text).not.toContain("2026-10-28T00:00:00.000Z");
  });

  it("interpolates the params into html and text", async () => {
    const content = await renderer.render("studentInvite", CTX, SAMPLE_PARAMS.studentInvite);
    expect(content.html).toContain("http://localhost:8002/welcome?token=t");
    expect(content.text).toContain("http://localhost:8002/welcome?token=t");
  });

  it("greets an invited student by name, and without one when no name is stored", async () => {
    const named = await renderer.render("studentInvite", CTX, SAMPLE_PARAMS.studentInvite);
    expect(named.text).toContain("Hi Sam, you've been invited to Acme");
    const unnamed = await renderer.render("studentInvite", CTX, {
      ...SAMPLE_PARAMS.studentInvite,
      studentName: null,
    });
    expect(unnamed.text).toContain("You've been invited to Acme");
    expect(unnamed.text).not.toContain("Hi ");
  });

  it("names the community and the space in a space invitation", async () => {
    const content = await renderer.render("invitedToSpace", CTX, SAMPLE_PARAMS.invitedToSpace);
    expect(content.subject).toBe("Founders Club invited you to SaaS");
    expect(content.text).toContain("Ann invited you to SaaS in Founders Club.");
  });

  it("links passwordReset to the reset url", async () => {
    const resetUrl =
      "http://localhost:8000/api/auth/reset-password/t?callbackURL=http%3A%2F%2Flocalhost%3A8001%2Freset-password";
    const content = await renderer.render("passwordReset", CTX, { resetUrl });
    expect(content.html).toContain(`href="${resetUrl}"`);
    expect(content.text).toContain(resetUrl);
  });

  it.each([
    ["course", "http://localhost:8002/courses/c1"],
    ["download", "http://localhost:8002/downloads/c1"],
  ] as const)("links an accessGranted %s to its portal page", async (contentType, url) => {
    const content = await renderer.render("accessGranted", CTX, {
      contentTitle: "Fly Tying 101",
      contentId: "c1",
      contentType,
    });
    expect(content.html).toContain(url);
    expect(content.text).toContain(url);
  });

  it("links eventGranted to the event page and to Google and Outlook calendars", async () => {
    const content = await renderer.render("eventGranted", CTX, EVENT);
    expect(content.subject).toBe("You're going to Conversation practice");
    expect(content.text).toContain("http://localhost:8002/events/evn_1");
    expect(content.text).toContain("Tuesday, May 12, 2026, 5:00 PM – 6:00 PM (Europe/London)");
    expect(content.html).toContain("Add to Google Calendar");
    expect(content.html).toContain(
      "https://calendar.google.com/calendar/render?action=TEMPLATE&amp;text=Conversation+practice&amp;dates=20260512T160000Z%2F20260512T170000Z",
    );
    expect(content.html).toContain("Add to Outlook");
    expect(content.html).toContain("https://outlook.live.com/calendar/0/action/compose?");
    expect(content.html).toContain("startdt=2026-05-12T16%3A00%3A00.000Z");
  });

  it.each(["eventStartingSoon", "eventChanged", "eventCanceled", "eventRevoked"] as const)(
    "links %s to the event page",
    async (id) => {
      const content = await renderer.render(id, CTX, SAMPLE_PARAMS[id]);
      expect(content.text).toContain("http://localhost:8002/events/evn_1");
    },
  );

  it("links a bundle accessGranted to the portal", async () => {
    const content = await renderer.render("accessGranted", CTX, {
      contentTitle: "All access",
      contentId: "bnd_1",
      contentType: "bundle",
    });
    expect(content.html).toContain('href="http://localhost:8002"');
    expect(content.text).toContain("Open your library");
  });

  it("fails for an email that links to an organization's apps when there is no organization", async () => {
    await expect(renderer.render("eventGranted", OUTSIDE, EVENT)).rejects.toThrow(/community app/);
    const reset = await renderer.render("passwordReset", OUTSIDE, {
      resetUrl: "https://admin.test/reset",
    });
    expect(reset.text).toContain("https://admin.test/reset");
  });

  it("fails for an email about a community when the organization has no app that serves it", async () => {
    const coursesOnly: TemplateContext = { ...CTX, communityApp: null };
    await expect(renderer.render("eventGranted", coursesOnly, EVENT)).rejects.toThrow(
      /community app/,
    );
    const course = await renderer.render("accessGranted", coursesOnly, {
      contentTitle: "T",
      contentId: "c1",
      contentType: "course",
    });
    expect(course.text).toContain("http://localhost:8002/courses/c1");
    await expect(
      renderer.render(
        "accessGranted",
        { ...CTX, courseApp: null },
        { contentTitle: "T", contentId: "c1", contentType: "course" },
      ),
    ).rejects.toThrow(/course app/);
  });

  it("links community things to the community app and course things to the course app", async () => {
    const ctx: TemplateContext = {
      ...CTX,
      courseApp: app("https://learn.acme.test"),
      communityApp: app("https://club.acme.test"),
    };
    const granted = (contentType: "course" | "download" | "community" | "event") =>
      renderer.render("accessGranted", ctx, { contentTitle: "T", contentId: "c1", contentType });
    expect((await granted("course")).text).toContain("https://learn.acme.test/courses/c1");
    expect((await granted("download")).text).toContain("https://learn.acme.test/downloads/c1");
    expect((await granted("community")).text).toContain("https://club.acme.test/communities/c1");
    expect((await granted("event")).text).toContain("https://club.acme.test/events/c1");
    const event = await renderer.render("eventGranted", ctx, EVENT);
    expect(event.text).toContain("https://club.acme.test/events/evn_1");
    const post = await renderer.render("newPostInSpace", ctx, SAMPLE_PARAMS.newPostInSpace);
    expect(post.text).toContain("https://club.acme.test/communities/");
    const lesson = await renderer.render(
      "courseActivityAdded",
      ctx,
      SAMPLE_PARAMS.courseActivityAdded,
    );
    expect(lesson.text).toContain("https://learn.acme.test/courses/");
  });

  it("lists each digest post with its author, space and comments, linked to the post", async () => {
    const content = await renderer.render("digest", CTX, SAMPLE_PARAMS.digest);
    expect(content.subject).toBe("Founders digest");
    expect(content.html).toContain("http://localhost:8002/communities/cmy_1/posts/pst_1");
    expect(content.html).toContain("http://localhost:8002/communities/cmy_1/posts/pst_2");
    expect(content.text).toContain("Welcome, everyone");
    expect(content.text).toContain("Sam in Announcements · 1 comment");
    expect(content.text).toContain("Ana in Speaking partners · 3 comments");
    expect(content.text).toContain("The latest posts from other members.");
    expect(content.text).not.toContain("haven't seen");
  });

  it("names every community a membership ended in, and links one to its page", async () => {
    const one = await renderer.render("membershipEnded", CTX, SAMPLE_PARAMS.membershipEnded);
    expect(one.subject).toBe("Founders has ended");
    expect(one.html).toContain("http://localhost:8002/communities/cmy_1");
    const two = await renderer.render("membershipEnded", CTX, {
      communities: [
        { communityId: "cmy_1", communityTitle: "Founders" },
        { communityId: "cmy_2", communityTitle: "Makers" },
      ],
    });
    expect(two.subject).toBe("Founders, Makers has ended");
    expect(two.html).toContain('href="http://localhost:8002/communities"');
  });

  it("links a mention in a chat to the chat, and one in a comment to the comment", async () => {
    const inChat = await renderer.render("mention", CTX, {
      authorName: "Sam",
      excerpt: "Hi",
      communityId: "cmy_1",
      chatTitle: "Group chat",
      chatId: "cht_1",
    });
    expect(inChat.subject).toBe("Sam mentioned you in Group chat");
    expect(inChat.html).toContain("http://localhost:8002/communities/cmy_1/chats/cht_1");
    const inComment = await renderer.render("mention", CTX, {
      authorName: "Sam",
      excerpt: "Hi",
      communityId: "cmy_1",
      postTitle: "Hello",
      postId: "pst_1",
      commentId: "cmt_1",
    });
    expect(inComment.html).toContain("http://localhost:8002/communities/cmy_1/posts/pst_1#cmt_1");
  });

  it("links a course activity email to the activity in its course", async () => {
    const content = await renderer.render(
      "courseActivityAdded",
      CTX,
      SAMPLE_PARAMS.courseActivityAdded,
    );
    expect(content.html).toContain("http://localhost:8002/courses/crs_1?activity=act_1");
  });

  it("names the organization in the sign-in and invite emails, and the brand outside one", async () => {
    const reset = await renderer.render("passwordReset", CTX, SAMPLE_PARAMS.passwordReset);
    expect(reset.subject).toBe("Reset your Acme password");
    const link = await renderer.render("magicLink", CTX, SAMPLE_PARAMS.magicLink);
    expect(link.subject).toBe("Sign in to Acme");
    const changed = await renderer.render("passwordChanged", CTX, {});
    expect(changed.subject).toBe("Your Acme password was changed");
    const invite = await renderer.render("studentInvite", CTX, SAMPLE_PARAMS.studentInvite);
    expect(invite.subject).toBe("You're invited to Acme");
    const staff = await renderer.render("memberInvite", CTX, SAMPLE_PARAMS.memberInvite);
    expect(staff.subject).toBe("You've been invited to join Acme");

    const outside = await renderer.render("passwordReset", OUTSIDE, SAMPLE_PARAMS.passwordReset);
    expect(outside.subject).toBe("Reset your Acme LMS password");
  });

  it("brands every email with the context brand name", async () => {
    const content = await renderer.render("magicLink", CTX, SAMPLE_PARAMS.magicLink);
    expect(content.html).toContain("Acme LMS");
  });

  it("renders the Headless LMS logo and icon", async () => {
    const content = await renderer.render("magicLink", CTX, SAMPLE_PARAMS.magicLink);
    expect(content.html).toContain('src="https://headless-lms.dev/logo.png"');
    expect(content.html).toContain('src="https://headless-lms.dev/apple-icon"');
  });

  it("escapes html in user-supplied params data", async () => {
    const content = await renderer.render("accessGranted", CTX, {
      contentTitle: "<script>alert(1)</script>",
      contentId: "c1",
      contentType: "course",
    });
    expect(content.html).not.toContain("<script>");
  });
});
