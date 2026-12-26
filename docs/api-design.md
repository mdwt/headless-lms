# API design: reads and writes across contexts

This document describes how the core API and endpoints are designed. Read it next to `docs/architecture.md`.

Headless LMS follows DDD and a hexagonal architecture, and `docs/architecture.md` and the domain docs describe the contexts and the rules each one enforces.

This doc is here to clarify how Writes and Reads are done in a domain, so that every endpoint in the API gets built the same way.

A context is the only one that writes to its own tables, but a read can join whatever tables it needs. Most of the mistakes we have had to undo came from applying the first half to reads as well.

Inside a context we separate writes from reads the way CQRS does, with commands for writes and queries for reads, although both work on the same database and the same tables.

## How to read this doc

**About the examples.** The SQL and code in this document are examples. They are here to make a rule easier to follow, and they are close to the real code, but they are not a spec and we don't keep them in step with it. Table names, method names and queries will change over time. An example that no longer matches the code doesn't make this document outdated, and it isn't something to report or fix. What has to hold is the rules.

In this document, an **aggregate** is the business data a context owns and enforces its rules on, like a member or a grant. It doesn't have to be a class with methods in the code. It's whatever a command loads to make a business decision and then saves.

A **DTO** is a read-only copy of data shaped for a caller, like a row in a member list with a name and photo joined in. You can show a DTO, but you can't save it, and you can't make a business decision from it. To change something, load the aggregate through its context's command.

A **query** is a read on the query path. It returns DTOs and never writes. It may join other contexts' tables to fill in things like names and photos, and nothing it returns is used for a business decision.

A **repository lookup** is how a command loads an aggregate, like `findById`. It reads only the context's own tables, and what it returns is checked against the rules and saved, so we don't call it a query.

A **SQL statement** is the database call itself, which queries, lookups and writes all run. When we mean the database call, we say "SQL," never "query."

A **port** is an interface declared in a context in the core, such as `OrganizationsRepository` or `OrganizationsQueries`. An **implementation** is the class or function in an adapter that fulfils a port. The SQL for repositories and queries lives in the database adapter.

**How commands and queries are named.** A command is named as a verb for what it does, like `createInvite`, `removePerson` and `setOrgRole`. A query is named `getX` when it returns one item and `listX` when it returns a list, like `getMember` and `listMembers`. A query's DTO is named for what it returns, like `MemberDetail` and `MemberListItem`.

| Term | What it is | Side | Example |
| --- | --- | --- | --- |
| **Data** | Rows in a context's tables | both | An `org_users` row |
| **Aggregate** | The business data a command loads, checks its rules against and saves, through its own context's repository. It doesn't have to be a class. | command | An org user with their role assignments |
| **DTO** | A plain object returned by a query. No methods. It may hold data joined from several contexts. It is never saved. | query | `MemberListItem` |
| **Resource** | What the HTTP API returns at a URL: a DTO serialized to JSON | API | `GET /api/organizations/people/:orgUserId` → `MemberDetail` |

## Architecture: DDD + hexagonal, with CQRS inside each context

**Headless LMS is DDD + hexagonal. Within each context, the API follows CQRS (light: same database and tables, separate command and query paths).**

CQRS doesn't replace or add to the architecture. It is a named pattern used inside each DDD context, and it is built with hexagonal ports and adapters.

| Layer | Answers | In Headless LMS |
| --- | --- | --- |
| **DDD** | How is the system split? | Bounded contexts: identity, organizations, content, entitlements, progress, discussion, assets, automations, integrations and reporting. Each context owns a fixed set of Postgres tables and its aggregates. Three stores are shared: the settings table, the credential store and the event outbox. |
| **Hexagonal** | How does each context connect to the outside? | The core defines **ports**, which are TypeScript interfaces. **Adapters** implement them or call them. **Driving adapters** call into the core: HTTP routes, MCP tools and workers. The CLI runs the database migrations and calls neither. **Driven adapters** are called by the core: the database adapter (repositories and queries), Better Auth, storage and email. |
| **CQRS (light)** | How do reads and writes work inside a context? | **Commands** go through the domain: service → repository port → aggregate → save. **Queries** go straight to SQL through a query port and return DTOs. Both use the same database and the same tables. |

```mermaid
flowchart LR
  subgraph DRIVING["Driving adapters"]
    HTTP["HTTP routes"]
    MCP["MCP tools"]
    WRK["Workers"]
  end
  subgraph CORE["Core: one bounded context, e.g. organizations"]
    direction TB
    subgraph CMD["CQRS command side"]
      SVC["Service: createInvite, removePerson, setOrgRole"] --> AGG["Aggregate (rules)"]
      SVC --> RP["Repository port: findById, save"]
    end
    subgraph QRY["CQRS query side"]
      QP["Query port: listMembers, getMember"]
    end
  end
  subgraph DRIVEN["Driven adapters"]
    DBR["DB adapter: repository impl (own tables only)"]
    DBQ["DB adapter: query impl (SQL, joins allowed)"]
    BA["Auth adapter"]
  end
  PG[("Database")]
  HTTP -->|"POST / PUT / PATCH / DELETE"| SVC
  HTTP -->|GET| QP
  MCP --> SVC
  MCP --> QP
  WRK --> SVC
  RP -.implemented by.-> DBR
  QP -.implemented by.-> DBQ
  DBR --> PG
  DBQ --> PG
  SVC --> BA
```

### More on CQRS

**Commands** change state, like "invite member" or "complete lesson". They go through the domain: they load the aggregate, check the rules, save, and maybe emit an event. They're where the invariants live, so they stay strictly inside one context.

**Queries** only read, like "list team members with names". They have no rules to protect, so they don't need aggregates. A query is one SQL statement that joins whatever it needs and returns a flat DTO shaped for the caller.

In practice, the light version is just that split in the same database, with the same tables.

## The rules

> A context owns the right to change its data and to decide what it means, not the right to stop others from seeing it.

- "Change its data" means that only the owning context's commands write to its tables.
- "Decide what it means" means the owning context holds the business rules for those rows, such as the status values, the allowed transitions and the invariants.
- "Not the right to stop others from seeing it" means any context's query may read another context's tables, in the same SQL statement as its own.

### Rule 1: writes belong to one context

**Rule.** Only the owning context runs mutations on its tables, and only through its own commands.

Headless LMS has defined domains (contexts) that encapsulate business functions. Following DDD, a context owns its tables, and nothing else writes to them. This ensures that business rules are owned by a context, making it easier to understand, extend and reason about.

When a change in one context has to change something in another context, the first context doesn't mutate the records of the other context. It calls a command (a.k.a. service implementation, interface) of the second. This is standard DDD and nothing new here.

**Allowed.** Inviting someone needs a person in identity and an org user in organizations:

```ts
// organizations service command
async createInvite(input, actor) {
  const person = await this.people.createUser({ email: input.email });   // identity's command: identity writes users
  await this.uow.run(async ({ organizations }) => {
    await organizations.createOrgUser({ orgId: actor.orgId, userId: person.id, status: "invited" }); // organizations' own table
    await organizations.upsertPendingInvite(actor.orgId, { email: input.email });                    // organizations' own table
  });
}
```

**Forbidden.** Organizations writes identity's table:

```sql
-- inside the organizations repository: forbidden
INSERT INTO users (id, email) VALUES ($1, $2);
```

**Forbidden.** Entitlements activates an org user:

```sql
-- inside entitlements: forbidden, org_users belongs to organizations
UPDATE org_users SET status = 'active' WHERE org_id = $1 AND id = $2;
```

**Shared stores.** Three tables belong to no single context. The settings table holds one row per organization, namespace and scope, and a context writes only the rows of its own namespace. The credential store holds secrets that integrations and automations write through the credential store port and reference by id. The event outbox receives every context's events, appended in the command's own transaction. A context writes a shared store only through its port and only its own rows.

### Rule 2: contexts refer to each other's records by ID

**Rule.** When a record refers to a record that belongs to another context, it stores that record's ID and nothing else. It never holds the other record itself or a copy of it. Domain code never reads another context's data through that context's repository or tables.

A column that holds the ID of another context's record may have a foreign key constraint. The constraint guarantees the ID exists. It doesn't give the referring context any right to write the referenced table.

**Allowed:**

```ts
type Comment = { orgUserId: string; activityId: string | null; /* … */ };
```

**Forbidden:**

```ts
type Comment = { author: OrgUser; /* another context's data inside discussion's aggregate */ };

// discussion service: forbidden, reads through another context's repository
const author = await organizationsRepository.findOrgUserById(orgId, comment.orgUserId);
```

### Rule 3: reads are not domain logic

**Rule.** A query may join tables from several contexts in one SQL statement. It returns a DTO and contains no business decisions.

Reads are allowed to cross the boundary that writes can't. A query that returns data to a caller, such as the list or detail endpoint of a REST resource, can join other contexts' tables in the same SQL statement, so each row comes back with the related data already in it. Examples of this are a list of comments that joins each author's name and avatar, or a member list that joins each person's profile details like name and photo.

Because the join happens in the database, a query doesn't have to fetch IDs and look the rest up through another context's service just to respect a context boundary, and the database can filter, sort and page the complete result. A list or a page of data for a caller is always a query, never a repository method.

Like every other statement in the API, a query reads the rows of one org only.

A query is one SQL statement. Every join, filter, search, sort and the page are in it, and the total of a list comes from the same statement or from a count over the same matched rows. Nothing is filtered, sorted, merged or paged after the rows come back, and a query makes no second read to fill in a row. What SQL cannot produce, such as a signed file link, is applied to the columns the statement already returned.

**Allowed.** A list of grants with each course's title, in one statement:

```sql
SELECT e.id, e.org_user_id, e.granted_at, e.expires_at, c.title AS course_title
FROM entitlements e
JOIN courses c ON c.org_id = e.org_id AND c.id = e.content_id   -- content's table, joined directly
WHERE e.org_id = $1
ORDER BY e.granted_at DESC
LIMIT $2 OFFSET $3;
```

**Forbidden.** Reading through services and paging in memory:

```ts
// forbidden
const ids = await organizationsService.listOrgUserIds(orgId);      // every ID in the org
const people = await identityService.getPeopleByIds(ids);          // every profile
return people.sort(byName).slice(page * size, (page + 1) * size);  // sort and page in memory
```

### Rule 4: queries never write and hold no business rules

**Rule.** A query never runs INSERT, UPDATE or DELETE, and it holds no business rules.

The important fact here is that a query never writes any data, and it doesn't own any business rules. A query joins data to provide the caller with the data it needs. This means a query doesn't work out for itself what that data means. Any business rule must go through the domain ports (i.e. the service implementation), which makes it paramount to know whether a read is a simple query to display data, or a lookup to check a rule.

A good example of the difference is finding a resource by ID to check rules in a business process, and finding a resource by ID to display its details in a client app:

| | `repository.findById` | `queries.getMember` |
| --- | --- | --- |
| Side | write | read |
| Returns | the aggregate, so a command can check its rules, change it and save it | a DTO to show, usually with names and other details joined in |
| Reads | its own context's tables only | its own tables joined with other contexts' |
| Used by | a command, to check a rule such as "is this the owner?" | an endpoint that shows one member |
| Leaves the core | never | yes, as the resource |

**Forbidden.** A command deciding from a query's DTO:

```ts
// forbidden: removePerson decides from a DTO
const member = await queries.getMember(orgId, orgUserId);
if (member.role.key === "owner") throw new OrganizationRuleError("The owner cannot be removed");
```

**Forbidden.** A query that writes. Marking notifications read is a command, never a side effect of listing them:

```sql
-- inside a query: forbidden
UPDATE notifications SET read_at = now() WHERE org_id = $1 AND user_id = $2;
```

**Forbidden.** Reading the auth provider's tables or stored credentials. Those hold secrets, and no query has a reason to return them:

```sql
SELECT u.external_id, s.ip_address FROM users u JOIN ba_session s ON …
```

### Rule 5: foreign keys may cascade across contexts

**Rule.** A foreign key between two contexts may cascade. When the database deletes rows this way it is protecting the integrity of the data, not writing on behalf of another context.

The command that deleted the parent still emits its own event.

What the foreign key should do depends on what the row means without its parent. A row that means nothing on its own should cascade, and a row that should outlive its parent should keep existing with its reference set to null. Use restrict only where the row has to stop the parent from being deleted.

### Rule 6: no screens in the API

Never add an endpoint, parameter or field for a screen. Lists return lists. Counts come from a summary endpoint.

### The short rule for agents

> Commands stay inside one context and go through its domain. Queries may join across contexts, but they never write and hold no business rules.

- A POST, PUT, PATCH or DELETE route, and an MCP tool that writes, calls one context's command. That command writes only its own context's tables.
- A GET route, and an MCP tool that reads, calls one query and no service. The query may join any context's tables in SQL.
- `pnpm lint` checks both, and names each route or tool that is an exception with its reason.
- Queries contain no INSERT, UPDATE or DELETE.

## How this looks in the API

Giving every context a query side raises a few practical questions. How does a request get from the route to the database? Is there a plain list of each resource and then a second, enriched one? What are things called, and who is allowed to call a query?

### One version of each resource

There aren't two versions of each resource. The split follows the HTTP method instead: a GET goes to a query, and a POST, PUT, PATCH or DELETE goes to the service. An MCP tool follows the same split by whether it reads or writes. Each GET endpoint returns whatever shape that resource should have for API callers, which is the enriched one, with the related data already joined in. So there's no separate "raw" list next to an "enriched" list.

Here's how it looks for the people in an org:

```
GET    /api/organizations/people             → route → organizations query listMembers    (one SQL statement with joins, returns MemberListItem[])
GET    /api/organizations/people/:orgUserId  → route → organizations query getMember      (returns MemberDetail)
POST   /api/organizations/invites            → route → organizations service createInvite → repository → aggregate
DELETE /api/organizations/people/:orgUserId  → route → organizations service removePerson → repository → aggregate
```

A command usually returns just the ID, or the result of a query read afterwards.

### A read is whole or refused

A read is either allowed or refused: 403 for a missing permission, 404 for an item the caller cannot see. When it is allowed it returns every field of its shape with its real value. A field is null only when the value itself is absent. Data some callers may see and others not is a different read with its own permission, for example moderation flags through the flags list or a person's email through the people reads, never a nullable field on a shared shape.

### Who calls a query

Queries aren't only for front ends. Anything that reads data to show it goes through queries: the web apps and the SDK through the HTTP API, MCP tools, and the live chat stream, which reads each chat and message it pushes through the chats queries as the stream's viewer.

The one thing that never uses them is domain code making a decision. If `removePerson` needs to check whether the person is the owner, it loads the aggregate through the repository, not a query's DTO. So the line isn't front end versus back end. It's reading to show versus reading to decide.

### Who may call a query

Each query port has an access table with one entry per query. The entry receives the caller and the query's arguments, checks the permission on the caller, and returns the scope the SQL filters on: the organization, the caller, and what this caller may see, such as the content items they hold a read permission on. The query runs with that scope and nothing else about the caller. The permission is decided in the access entry only; the SQL, the route and the MCP tool decide nothing about it. A port method without an access entry does not compile, and routes and tools reach a query only through its guarded form, which takes the caller where the port takes the scope.

### Not visible is not found

A permission the caller lacks outright is a 403 from the access entry. Inside the permission, what the caller may see is a condition in the SQL. A single item that fails it is answered as not found, the same as an item that does not exist. A list leaves such rows out, and a list read under one parent, such as a community's chats, answers not found when the caller may not see the parent. The answer never says whether a hidden item exists.

### Whose permission a read evaluates

The caller's permissions come from the actor through the scope; the SQL only compares ids against what the scope says the caller holds. Another person's standing, when a count or a list needs it, such as who counts as a member of a community, is computed in SQL by shared fragments. These fragments, and the ones that decide which items an active grant opens, mirror the rules of the organizations and entitlements contexts. They are the only core rules written a second time on the query side, and a Postgres test holds each fragment to the same answers as the core.

### What a query implementation is given

A query implementation takes the database and a small set of core ports for what SQL cannot produce: a signed or public file link for a key the statement returned, the post file links built on those, a code catalog such as the role definitions or the notification categories, and a parser for a stored body. It may also take a logger. It applies them to the columns the statement already returned. It never takes a service, a repository or another query, and never reads the database through them. The one exception is the list of where a library file is used: each context answers for its own references, so once the file is known to be visible to the caller, the assets query asks the assets service, which asks each of them.

### Reads that are not queries

A GET that returns no stored data of an organization is not a query, and the lint rule names it as an exception with its reason. These are: a code catalog (the permissions, the automation actions and triggers, the notification types); the caller's own permissions as resolved for the request; the installation's configuration (the integrations and notification channels it is set up with, the push providers); data that lives in the auth provider or the credential store, which no query reads (connected apps, API keys, a webhook secret); a lookup before sign-in or without an organization caller (an app by its domain, an invite by its token, the platform's organization lookup); and a stream. A write that returns a secret once (a new API key, a rotated webhook secret), a write with no organization caller to read the result as (creating an organization, the platform creating or changing one, a video host's notification), and a write that returns an outcome rather than a resource (an acceptance, an action's answer, whether a report completed an activity) read nothing back. Anything else that reads an organization's data is a query.

## In short

Writes stay inside the context that owns the data, while reads may join across contexts to return complete rows.
