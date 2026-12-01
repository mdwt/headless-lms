# Reporting — Domain Spec

Reporting holds the reads that belong to no single context. Each one counts across the records of several contexts, and none of those contexts owns the figure. Reporting owns no data of its own and writes nothing. The other contexts do not import it. The composition root and the database adapter's implementation of its queries do, and routes and MCP tools call its queries through the composition root.

## Scope

- Owns two reads, the **organization's overview** and a **community's analytics**.
- Each read is a query on reporting's query port, with an access entry that checks the caller's permission, like the queries of every other context.
- Every other read belongs to the context whose resource it returns. A course's learners, an event's attendees and a community's members are entitlements' queries; a course's analytics and a person's progress are progress's; a person's notifications are automations'.

## Reads

- **Overview** (`analytics:read` on the org) — counts over the whole organization of the published courses, the draft courses, the people an active grant opens at least one content item to, the active grants that expire within the next 14 days, and the published events that have not ended.
- **Community analytics** (`communities:read` on the community or the org) — counts for one community of its members, counted as its member list counts them (the people an active grant opens the published community to, and the holders of `communities:read` on it), the people who wrote a post, a comment or a chat message in it in the last 30 days, the chat messages ever sent, the flags ever raised on its posts, comments and messages and how many of them are resolved, the people a grant that opens it expired for in the last 30 days, and of those the people an active grant opens it to now. Each person counts once.

Each read is one SQL statement over the tables of content, entitlements and discussion that runs when a caller asks for it, and stores nothing.

For example, Sarah holds `communities:read` on Spring cohort and opens its analytics: 40 members, 12 active in the last 30 days, 3 flags raised and 2 of them resolved.

## Boundaries

- Reporting's queries read other contexts' tables, like every query, and never the auth provider's tables or the credentials store.
- Reporting writes nothing and owns nothing.
- The other contexts may not depend on reporting.
- The composition root and the database adapter may depend on reporting.

## Tables

Reporting writes no table. The `content_access` view, which lists the content items each active grant opens, sits in reporting's schema module, and no query reads it.

## Build state

The overview and community analytics are built.
