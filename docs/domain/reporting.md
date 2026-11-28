# Reporting — Read Domain

The read domain. It reads every other context and answers whoever needs data that no single context holds. It owns no data of its own and writes nothing. The other contexts do not import it. The HTTP layer and the composition root do.

There are two services, one per product. A person calls the service for the product they are logged into. Each read checks the person's permissions itself; there is no service per role.

## Scope

- Owns **composed reads** across the contexts. Each product has one service, and that service holds every read that product asks for.
- Reads the domains' data directly and computes each report on demand, except people: a report that names, searches or sorts people gets them from organizations, never from identity's tables.
- Owns no records and no writes. It is purely a read side.

## Why it's a read domain

Domains own per-entity facts: progress knows one student's progress through one course, entitlements knows one grant. None aggregates _across_ entities, and they shouldn't — that would mean one context reaching across many. Reporting is where that aggregation lives: it reads the domains and rolls their facts up into reports. It owns nothing; every report is computed fresh from the domains' current data.

## Services

### `reporting/member`

The person in the member product. A student in a course, a member in a community, and a moderator all call this service. One org user. The course screen and the community screen call it for different methods. The screen does not choose a second reporting service, and the person's roles do not either. Entitlements decide what that person can see, and the read permission of a content type opens it without a grant.

- **Courses** — the published courses they hold, directly or through a bundle, each with its published lessons and how many of them the person completed and started; searched by title and category, filtered by their progress (not started, in progress, completed), sorted by title, category, progress, last activity or date, and paged in the database.
- **Summary** — how many of those courses are not started, in progress and completed, by the same rules as the progress filter, and how many of their published lessons the person completed, in one query. The course list carries no counts; a screen's figures come from here.
- **Course outline and one lesson** — a course's modules in order with its published lessons and only the settings asked for, and one published lesson with its whole settings and the links of its own files.
- Their progress in a course.
- **Downloads** — the published downloads they hold, each with the number of files ready to download, searched, sorted and paged in the database; and one download with its files.
- **Directory** — the people in one community: members from their grants and holders of `communities:read` on it, each with their profile and, for team, the name of their role there, in name order and searched by the name each shows, never by an email. No write-context owns this join.
- **Community home** — every space of the community with its topics, links, post defaults, member count and where the person stands with it, plus the community's description and direct-message settings, and whether the person can create events. The community's thumbnail and the spaces' images show while the community is published, and to holders of `communities:read` on it before then. One space can be read on its own in the same shape.
- **Events** — an event as the person may see it. A holder of `events:read` on it sees it in any status, with everything. An attendee, directly or through a bundle, sees a published or canceled event with its location and files, and its recording after the end when replay is on. Anyone else in the org sees a published `public` event without its location, files and recording. Each event carries its attendee count, the faces of up to ten attendees, the places left, and what the person can do with it: whether they attend, can register, can open it, can manage its attendees, can edit, cancel or delete it. The events can be listed upcoming or past, and only the ones the person attends, searched by title and sorted by start or title.
- **Event calendar file** — the event as a calendar entry with its title and times, its event page when an app serves the community, and its location and meeting link when the person can open it.
- **Event attendees** (`events:read`) — the people attending, each with their name, photo, how they got their place (registered, added, automation or bundle) and when, searched by the name each shows and sorted by date or name.
- **Notification list** — the person's notifications shown in the app, newest first or oldest first, filtered by community, category, reason, kind or unread and searched by the text stored when each was sent, with the current titles and names of what they are about. Something the person can no longer open, or that was deleted, is left blank.
- **Unread counts** — how many unread notifications the person has that match the notification list's filters, and of those how many are outside any community and in each community they can open. The list itself carries no count.
- **Event files** (`events:read`) — the ready files of an event, each with its file's name, type and size and a signed link, in the order they were put in or sorted by name, size or date, searched by the name shown and the filename, and paged in the database.
- **Notification settings** — the person's notification settings in a community or for the org: each category with its channels, what each is set to, what it would be without the person's own choice, and, for a category set per space, each space they can open. A community's settings also carry its digest schedule.

The `/api/member` prefix is the member HTTP API. Its course, download, progress, directory and community-home routes, the event reads, the event calendar file and the event attendee list, the notification list, the unread counts and the read of the notification settings call `reporting/member`, as do the file links for the thumbnails and covers of unpublished items, lesson files, download files and event files: entitlements says whether the member may open the item, content says whether the file belongs to it, and assets signs the storage link. Profile photos and the thumbnails and covers of published items are public images with no route. Comments, the org, marking notifications read and changing notification settings under that prefix call the context that owns the operation.

### `reporting/admin`

The person in the admin app, whatever their role. Each report needs a permission, and a course report needs it on that course.

- **Org overview** (`analytics:read`) — across the whole org: total enrolments and trend, active learners, completions, and the number of upcoming events.
- **Enrollment series** (`analytics:read`) — enrolments over a window of days.
- **Course completion** (`progress:read`) — for a course, average completion and how many have started and finished. Read across entitlements, progress, and the course structure. ("61% average completion, 104 started, 38 finished.")
- **Course learners** (`progress:read`) — everyone with a grant that opens a course, directly or through a bundle, active or not, each with that grant and their progress, read from the learner's course record that progress keeps. Searched, filtered by grant status, and sorted by name, email, grant date, last activity or lessons completed.
- **Course summary** — for a course, the learners per grant status (active, expired, revoked) with `progress:read` on it, and its comments per status (pending, published, removed, reported) with `courses:moderate` on it, counted by discussion. A part the caller cannot read is left out.
- **Download summary** — how many people have active access to a download, directly or through a bundle, with `access:read`, and how many ready files it has and their total size, with `downloads:read` on it. A part the caller cannot read is left out.
- **Download and event files** (`downloads:read`, `events:read`) — the ready files of a download or an event, each with its file's name, type and size and a signed link, in the order they were put in or sorted by name, size or date, searched by the name shown and the filename, and paged in the database. Content owns the links and assets the files, so the list is a read across both.
- **Community summary** — how many spaces a community has, with `communities:read` or `communities:moderate` on it, and how many people have active access to it, directly or through a bundle, with `access:read`. For a moderator who is a member of the community, what awaits moderation in each space they can open and the flagged messages, counted by discussion. A part the caller cannot read is left out.
- **Course engagement** (`progress:read`) — for a course, where students drop off: which lessons or assessments are completed by most and abandoned by most.
- **Learner record** (`people:read`) — for one learner, every course they're enrolled in, how far through each, and what they've completed. Read across their entitlements, their progress, and the course structure.
- **Learner activity** (`people:read`) — for one learner, what they've started but not finished, and when they were last active.
- **Students** (`people:read`) — the people whose org role is Member: each learner with their enrolment count and overall progress, filtered, sorted and paged. Asked for the students without access to a product, for a grant picker, it needs `access:read` as well, and the product must exist.
- **Community members** (`access:read`) — the people who hold a community, directly or through a bundle, searched, sorted by name or email, and paged. Asked for the members who can still be placed in a space, the space must be in that community.
- **Community analytics** (`communities:read`) — member count, active members, posts per space, comments per post, messages sent, flags raised and resolved, grants lapsed and renewed.
- **Event attendees** (`events:read`) — the people attending an event, directly or through a bundle, each with their name and email, how they got their place and when, searched and sorted by date, name or email.
- **Event analytics** (`events:read`) — for an event, the attendees now and how many came by each source (registered, added, automation, bundle), the capacity, the direct grants now revoked, and the current direct grants by grant date up to the start. ("9 attendees: 7 registered, 1 added, 1 through a bundle; 1 revoked.")

## Build state

`reporting/member` and `reporting/admin` are built. The member service answers courses, the course outline and one lesson, course progress, downloads, the community directory, the community home and events with their calendar file, attendees and files, each with the signed links of the files it shows, and the notification list, the unread counts and the notification settings. The admin service answers the org overview, the enrollment series, course analytics, course learners and the course summary, the download summary and the files of downloads and events, the community summary, the students, a learner's record, community members, community analytics, and event attendees and analytics.

## Boundaries

The contexts' boundaries hold because no context reaches into another. Reporting is the deliberate exception — it reads across all of them. It lives in `packages/core`, exported as `@headless-lms/core/reporting/*`, and the other contexts do not import it. Enforced by the boundary linter:

- Reporting may read the domains' data for aggregation — the one place allowed to depend on multiple contexts at once.
- People are the exception. Reporting reads no identity table. It pages and counts org user ids, and names the people on the page with organizations' profiles by id, so an invited person shows only the email on the organization's own invite. A name search or name sort asks organizations for the matching org user ids in name order and pages through them in the database.
- Reporting writes to nothing and owns nothing.
- The other contexts may not depend on reporting.
- The inbound layer and composition may depend on reporting.
