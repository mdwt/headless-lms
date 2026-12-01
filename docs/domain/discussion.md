# Discussion — Domain Spec

Owns learner-generated discussion on content — the comments written against an
activity, the replies, reactions and flags they attract, and the moderation
state that decides who sees what. It owns what learners said; content owns what
the author made.

## Scope

- Owns the **comment**: its author, the activity it attaches to, what it replies
  to, its body, and its moderation state.
- Owns **reactions** to comments and **flags** on comments.
- Reads the **discussion settings** on a course and the **comments state** on an
  activity. Content owns both as part of the course's definition and is the only
  writer; discussion applies them.
- Owns the **moderation lifecycle**: what state a comment is in and who may
  change it.
- Comments attach to an activity — the leaf a learner opens — or, in a
  community, to a post. There are no module-level or course-level comments.
- References the activity its comments attach to (content), the org user who
  wrote each comment (organizations), and access to the content (entitlements).
  Does **not** own content, access, identity, or notification delivery.
- Discussion stores the org user who wrote each comment, post and message.
  Its queries join the name and photo of authors, of the people who remove and
  flag, of the people mentioned and of chat participants, by the rule in
  organizations' "People in an organization", so an invited author shows no
  name or photo. A comment, post or message whose author was removed from the
  organization stays, with no author.
- Owns a member's **follows and mutes** on posts, spaces and chats, the
  **mentions** in what members write, and the **digest ledger**.
- Defines the timed work that publishes a scheduled post and that opens a
  community's digest when it is due.

## Capabilities

- **Post a comment** — attach a comment to an activity, as a root comment or as
  a reply to an existing comment.
- **Edit and remove** — an author revises or removes their own comment.
- **List comments** — return an activity's comments with their authors,
  reactions and moderation state, nested or flat according to settings.
- **React** — add or remove a reaction to a comment.
- **Flag** — flag a comment for moderator attention, with an optional reason.
- **Moderate** — approve a comment awaiting review, remove a published one,
  restore a removed one, resolve its flags.
- **List the comments to moderate** — the comments on the courses and
  communities a person moderates, in every status, filtered by status, by
  whether they carry an open flag, and by course, community, activity or
  author.
- **Resolve settings** — read a course's discussion settings and an activity's
  comments state from content and resolve what the activity accepts and serves.
  Setting them is a content capability.

## Model

### Entities

- **Comment** — the author, the activity it attaches to, the comment it replies
  to (unset for a root comment), the body, the moderation state, who removed it
  (unset unless removed), and when it was written and last revised.
- **Reaction** — one person's reaction of one kind to one comment. No body. One
  per person, per comment, per kind.
- **Flag** — one person's flag on one comment, with an optional reason. Once a
  moderator resolves it, it records when, by whom, and whether the moderator
  dismissed it or removed the comment. One per person, per comment.

### Settings discussion reads

Neither is a discussion entity. Both are part of the course's definition in
content, written only by content and read by discussion.

- **Discussion settings** — per course: whether discussion is enabled, whether
  replies are allowed, whether comments require review, whether reactions are
  enabled.
- **Comments state** — an optional per-activity override of the course setting:
  `visible | hidden | locked`.

### Moderation state

- **Pending** — awaiting review. Reached only where the settings require review.
- **Published** — served in the activity's comments.
- **Removed** — the body is no longer served; the comment is retained.

A removed comment is retained because its replies hang off it. It is served as a
placeholder holding its position when the reader can see at least one of its
replies, and not served at all otherwise — a marker with nothing beneath it is
noise, so whether it appears depends on what that reader is shown. It records
who removed it — its author or a moderator — and the placeholder says which.

### Comments state

Resolved per activity: the activity's comments state if set, the course setting
otherwise. There is no deeper cascade.

- **Visible** — comments are served; new comments are accepted.
- **Hidden** — comments are not served. Existing comments are retained and
  reappear if it becomes visible.
- **Locked** — comments are served read-only. Existing comments stay readable;
  no comment, reply or reaction is accepted. Flags still are — a locked
  activity can still contain something that needs a moderator.

Comments state governs visibility of the activity's comments, never a comment's
moderation state. Locking removes nothing; hiding un-publishes nothing.

### Authors and moderators

A comment names the person who wrote it. Learners and team write comments the
same way, and the domain records which person, not what kind of person.

An author's permissions are resolved from organizations each time comments are
read, and are never recorded on the comment. They decide three things, always
on the comment's own course or community; the course is resolved through the
activity the comment attaches to.

- **Badge** — an author who is team on the course or community carries a badge
  with the name of their role there.
- **Review** — an author who holds `courses:moderate` on the course, or
  `communities:moderate` on the community, skips review: whoever approves
  others' comments isn't held for review.
- **Moderation** — a holder of `courses:moderate` on a course moderates its
  lesson comments and sees the held and removed ones. A holder of
  `communities:moderate` on a community moderates its posts, post comments and
  messages, and moderates as a member of the community.

An author has full control of their own comments: read, revise, remove, with no
time limit and regardless of replies. Edits are not versioned. An edit is
evented, naming the people it newly mentions.
A locked activity still lets an author withdraw their own comment; it refuses a
revision.

### Review

Where the resolved settings require review, a comment is created **pending**: it
is served to its own author marked as awaiting review, and to nobody else. It is
not a reply target until it publishes. Approving it publishes it; rejecting it
removes it, recorded against the moderator.

Review applies to authors who don't skip it. A comment by someone who skips
review is created published.

Review is evaluated when a comment is written and never again. Turning it on
leaves published comments alone; turning it off does not release what is
pending.

Every comment is reviewed on its own. Approval attaches to the comment, not to
its author, so a learner is reviewed on every comment for as long as the setting
is on.

### Flags

A flag never changes a comment's moderation state. Flags accumulate as evidence
and a moderator resolves them; the state changes only when a moderator or an
automation changes it. A moderator who removes a comment resolves its open flags
as removed. Flagging has no effect the flagger can observe, and no automation is
present unless one is configured.

### Where comments to moderate are listed

A moderator can narrow the comments to moderate to one course. A comment on an activity
records only the activity it attaches to; which course that activity sits in is
content's fact and can change when a course is restructured, so the list joins
it when it is read rather than copying it onto every comment. A community's
flags list holds the open flags on its posts, on comments on its posts and on
its chat messages, and a moderator can narrow the flags on posts and their
comments to one space.

## Boundaries

1. **discussion → content** — discussion references the activity its comments
   attach to, or the post's space; content owns both. Content asks discussion
   only whether posts use a space's topics, before it removes them. Which course an activity sits in is content's fact — discussion
   resolves it when it resolves settings or lists comments and never stores a copy. A post
   stores the community id, because a space is not moved between communities.
   A course's discussion settings, an activity's comments state, a space's post
   defaults and a community's chat settings are content's too: content defines
   and writes them, discussion reads them to decide what it accepts and serves.
   Removing an activity removes its comments, reactions and flags. Removing a
   space removes its posts.
2. **discussion → organizations** — discussion references the person's org user
   in the org on every comment, reaction and flag, and calls organizations for
   their permissions on the course or community. Its queries join authors' names
   and photos by the rule in "People in an organization", and its service never
   reads identity. Organizations owns the org user, the roles and the
   permissions; discussion stores none of them.
3. **discussion → entitlements** — an activity's comments are gated by access to
   the content it attaches to. Entitlements resolves access; discussion serves
   and accepts nothing for content a person cannot open. Entitlements decides
   access; discussion decides moderation.
4. **discussion → automations** — discussion emits events; automations decides
   what follows. Notifications are automations' system process: it reads
   authors, followers, thread participants, chat participants and mutes from
   discussion to decide who an event concerns. Auto-removal of a heavily
   flagged comment is a configured automation, not behaviour of this domain.

## Events

- `discussion.comment.created` — a comment was posted.
- `discussion.comment.published` — a pending comment was approved.
- `discussion.comment.reported` — a comment was flagged.
- `discussion.comment.removed` — a comment's body stopped being served; names who removed
  it, so an author's removal and a moderator's are distinguishable.
- `discussion.comment.restored` — a removed comment is served again. It names the comment
  and who restored it, and carries no mentions.
- `discussion.comment.updated` — a comment was edited; names the people it newly mentions.
- `discussion.comment.reaction.added` — a comment got its first reaction of a kind from a
  person.
- `discussion.comment.flags.resolved` — a moderator dismissed a comment's open flags, or
  removed the comment and its open flags were resolved as removed.

Each names the comment, its author, and the activity or post it attaches to. A
comment on a post also carries the community id. A publish names everyone the
comment mentions. A restore carries the comment as published again, with no
mentions, so mention and reply notifications stay with the original publish.
Later reactions of the same kind and comments state changes are not evented.

## Community

Discussion also owns what members write inside a community.

- **Post** — what a member writes in a space: author, space, community, title,
  body, topic, status (`draft | scheduled | pending | published | removed`),
  and a cover that is an asset id. `community_id` is stored on the row. A post
  enters `pending` when the space requires review and the author doesn't hold
  `communities:moderate` on the community, and is published otherwise. `comments_closed` and `reactions_enabled` are
  null when the space default applies. `pinned` is a boolean.
- **Comment on a post** — the same comment, targeting the post, storing the
  community id, created `published`. Flags and removal moderate it.
  `requireReview` applies to posts.
- **Follow, mute, bookmark, reaction, flag** — a member's state on a post. A
  flag does not change the post. A space can be muted too.
- **Subscription** — a member's follow or mute on a post, space or chat. A
  post can be followed or muted; a space or chat only muted. A mute can end at
  a given time. A follow brings the member the post's new comments; a mute
  stops activity in the item from reaching them, except mentions, actions on
  them and moderation work.
- **Mention** — a person named in a post, comment or message, recorded when
  they are first mentioned there.
- **Posts list** — a community's posts in the spaces the reader can open.
  Every reader sees the published posts and their own in every status, and a
  holder of `communities:moderate` on the community also sees the pending and
  removed ones. A reader can narrow the list to a space, a topic, an author,
  their bookmarks or a status, and a moderator to the flagged posts. Pinned
  posts come first, then the newest, unless the reader asks for another sort.
- **Flags list** — a community's open flags on posts, on comments on posts and
  on chat messages, each with who raised it and why, for a holder of
  `communities:moderate` on the community.
- **Chat** — a private thread in one community. Every chat table carries the
  community id: the chat, its participants, its messages, attachments,
  reactions, flags, and blocks. A DM is two people, at most one per community.
  A group chat is three or more and is created open. A message request is a
  direct chat awaiting acceptance. A mute is a subscription state on the chat,
  as on a post or space, with an optional end time.
- **Block** — two people inside one community. While it stands, a message
  from either of them to the other is refused there, in their direct chat and
  in a group chat they share, and neither can start a chat with the other or
  be added to a group chat the other is in. The chats they share keep their
  status and their messages, and the other participants of a group chat can
  still send. Another community is untouched.
- **Read mark** — the latest message a participant has read in a chat. It only
  moves forward; marking an older message read changes nothing.
- **Live chat** — a member following their chats in a community as they
  change. Every change to a chat they are in reaches them while they are an
  active participant: new, edited and deleted messages, reactions, the chat's
  state and participants, their own read marks, mutes and unread counts, and
  who is typing. Live updates are a delivery of current state, not a record:
  a member who missed some reads the chats again. Typing is not stored.

- **Scheduled post** — a post with a time to publish. At that time it is
  published, or sent to review when the space requires it. Until then the
  author can move it, publish it now, or unschedule it back to a draft.
- **Digest ledger** — per community, the latest digest time already handled,
  so a digest goes out once per slot of the community's schedule and never for
  a slot already past.

A post's topic is a topic of its own space. A topic cannot be deleted while a
post references it.

Moderating a community needs `communities:moderate` on it: reviewing,
approving, removing, restoring, pinning and locking posts and comments,
deleting messages and reading the attachments of flagged messages, locking
chats, managing space members and join requests, and resolving flags. The
permission counts only for a member of the community; to a holder who is not a
member, the community and everything in it read as not existing. A person is team in a
community when their role there, or their org role, is a team role; the
community's DM settings say whom team and members may message.

Events, in addition to the comment events: `discussion.post.created`, `discussion.post.updated`,
`discussion.post.published`, `discussion.post.removed`, `discussion.post.reported`, `discussion.chat.created`,
`discussion.chat.updated`, `discussion.chat.participant.added`, `discussion.message.sent`, `discussion.message.updated`,
`discussion.message.deleted`, `discussion.message.reported`, `discussion.post.reaction.added`,
`discussion.message.reaction.added`, `discussion.chat.read`, `discussion.message.reactions.changed`,
`discussion.chat.muted`, `discussion.post.flags.resolved`, `discussion.message.flags.resolved`,
`discussion.member.blocked`, `discussion.member.unblocked` and `discussion.digest.due`. A publish names everyone a post or
message mentions, an edit only the people it newly mentions, and a reaction
event fires for a person's first reaction of a kind. `discussion.chat.read` fires when a
participant's read mark moves forward, `discussion.message.reactions.changed` whenever a
member's reaction on a message changes or is withdrawn, and `discussion.chat.muted` when
a member mutes a chat or clears the mute. These three are a member's own state
and have no public form: they are not automation triggers or webhook events.
`discussion.post.flags.resolved` fires when a moderator dismisses a post's open flags, or
removes the post and its open flags are resolved as removed.
`discussion.message.flags.resolved` fires when a moderator dismisses a message's
open flags, naming the message, its chat and community, and who resolved them.
`discussion.member.blocked` and `discussion.member.unblocked` fire when a block
between two people in a community is made or lifted; they have no public form
either, so the blocked person is never told. Each of these fires only when
something changed. `discussion.digest.due` fires when a
community's digest schedule comes round. A transition the row does not store,
such as the status a post had before it published, is
`metadata.previousStatus`. A comment on a post is created published, so of the
publishing events it emits `discussion.comment.created` only.

## Tables

Discussion writes these tables:

- `comments`, `comment_reactions` and `comment_flags` — comments on activities and posts, their reactions and their flags.
- `posts`, `post_reactions`, `post_bookmarks` and `post_flags` — posts and members' reactions, bookmarks and flags on them.
- `chats`, `chat_users`, `messages`, `message_attachments`, `message_reactions` and `message_flags` — chats, their participants and read marks, and their messages with attachments, reactions and flags.
- `blocked_users` — blocks between two people in a community.
- `subscriptions` — follows and mutes on posts, spaces and chats.
- `mentions` — the people named in posts, comments and messages.
- `digest_runs` — the digest ledger.

## How comments accrue

A worked example for context. Discussion is enabled on a course with review off.

A student opens a video and asks a question. Access is resolved first — they
hold an active grant — and the comment is created published; `discussion.comment.created`
is emitted. James, Instructor on the course, replies. He is team on the
course, so his reply carries the badge "Instructor", or the org's name for the
role, whenever the comments are read. Another student reacts to it; reacting
the same way again changes nothing.

A third student posts something abusive and two replies land beneath it. Two
students flag it. The comment stays published — flags do not change state —
and appears among the comments James moderates with two open flags. James holds
`courses:moderate` on the course, so he removes it, which resolves both flags. Because it has replies, a placeholder is served in
its position naming a moderator as remover, and the replies below it read in
order. A student elsewhere removes their own comment; it has no replies, so it
is not served at all.

Review is then turned on for the course. The existing comments are unchanged.
The next learner's question is created pending: they see it marked as awaiting
review, nobody else does, and nobody can reply to it. James's next comment is
created published, because he holds `courses:moderate` there. He approves the
question from the comments he moderates and `discussion.comment.published` is emitted. The same learner's next question is
pending again.

When the cohort closes, the introduction lesson's comments are set to hidden
and the rest are locked. The locked activities stay readable and accept nothing
new.
