# API design: reads and writes across contexts

This document describes how the core API is designed. Read it next to `docs/architecture.md`.

Headless LMS follows DDD and a hexagonal architecture, and `docs/architecture.md` and the domain docs describe the contexts and the rules each one enforces.

This doc is here to clarify how Writes and Reads are done in a domain, so that every endpoint in the API gets built the same way. A context is the only one that writes to its own tables, but a read can join whatever tables it needs. Most of the mistakes we have had to undo came from applying the first half to reads as well.

Inside a context we separate writes from reads the way CQRS does, with commands for writes and queries for reads, although both work on the same database and the same tables.

## How to read this doc

**About the examples.** The SQL and code in this document are examples. They are here to make a rule easier to follow, and they are close to the real code, but they are not a spec and we don't keep them in step with it. Table names, method names and queries will change over time. An example that no longer matches the code doesn't make this document outdated, and it isn't something to report or fix. What has to hold is the rules.

In this document, an **aggregate** is the business data a context owns and enforces its rules on, like a member or a grant. It doesn't have to be a class with methods in the code. It's whatever a command loads to make a business decision and then saves.

A **DTO** is a read-only copy of data shaped for a caller, like a row in a member list with a name and photo joined in. You can show a DTO, but you can't save it, and you can't make a business decision from it. To change something, load the aggregate through its context's command.

A **query** is a read on the query path. It returns DTOs and never writes. It may join other contexts' tables to fill in things like names and photos, and nothing it returns is used for a business decision.

A **repository lookup** is how a command loads an aggregate, like `findById`. It reads only the context's own tables, and what it returns is checked against the rules and saved, so we don't call it a query.

A **SQL statement** is the database call itself, which queries, lookups and writes all run. When we mean the database call, we say "SQL," never "query."

| Term | What it is | Side | Example |
| --- | --- | --- | --- |
| **Data** | Rows in a context's tables | both | An `org_users` row |
| **Aggregate** | The business data a command loads, checks its rules against and saves, through its own context's repository. It doesn't have to be a class. | command | An org user with their role assignments |
| **DTO** | A plain object returned by a query. No methods. It may join several contexts' exposed fields. It is never saved. | query | `MemberListItem` |
| **Resource** | What the HTTP API returns at a URL: a DTO serialized to JSON | API | `GET /api/organizations/people/:orgUserId` → `MemberDetail` |

## Architecture: DDD + hexagonal, with CQRS inside each context

**Headless LMS is DDD + hexagonal. Within each context, the API follows CQRS (light: same database and tables, separate command and query paths).**

CQRS doesn't replace or add to the architecture. It is a named pattern used inside each DDD context, and it is built with hexagonal ports and adapters.

| Layer | Answers | In Headless LMS |
| --- | --- | --- |
| **DDD** | How is the system split? | Bounded contexts: identity, organizations, content, entitlements, progress, discussion, assets, automations, integrations and reporting. Each context owns a fixed set of Postgres tables and its aggregates. |
| **Hexagonal** | How does each context connect to the outside? | The core defines **ports**, which are TypeScript interfaces. **Adapters** implement them or call them. **Driving adapters** call into the core: HTTP routes, the CLI, MCP and workers. **Driven adapters** are called by the core: the database adapter (repositories and queries), Better Auth, storage and email. |
| **CQRS (light)** | How do reads and writes work inside a context? | **Commands** go through the domain: service → repository port → aggregate → save. **Queries** go straight to SQL through a query port and return DTOs. Both use the same database and the same tables. |

```mermaid
flowchart LR
  subgraph DRIVING["Driving adapters"]
    HTTP["HTTP routes"]
    CLI["CLI / MCP / workers"]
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
  HTTP -->|"POST / PATCH / DELETE"| SVC
  HTTP -->|GET| QP
  CLI --> SVC
  CLI --> QP
  RP -.implemented by.-> DBR
  QP -.implemented by.-> DBQ
  DBR --> PG
  DBQ --> PG
  SVC --> BA
```

In this document:

- A **port** is an interface declared in a context in the core. Examples: `OrganizationsRepository` and `OrganizationsQueries`.
- An **implementation** is the class or function in an adapter that fulfils a port. The SQL for repositories and queries lives in the database adapter.

### More on CQRS

**Commands** change state, like "invite member" or "complete lesson". They go through the domain: they load the aggregate, check the rules, save, and maybe emit an event. They're where the invariants live, so they stay strictly inside one context.

**Queries** only read, like "list team members with names". They have no rules to protect, so they don't need aggregates. They can be one SQL statement that joins whatever it needs and returns a flat DTO shaped for the caller.

In practice, the light version is just that split in the same database, with the same tables.

## The rules

> A context owns the right to change its data and to decide what it means, not the right to stop others from seeing it.

- "Change its data" means that only the owning context's commands write to its tables.
- "Decide what it means" means the owning context holds the business rules for those rows, such as the status values, the allowed transitions and the invariants.
- "Not the right to stop others from seeing it" means any context's query may read the columns the owner exposes, in the same SQL statement as its own tables.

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

Because the join happens in the database, a query doesn't have to fetch IDs and look the rest up through another context's service just to respect a context boundary, and the database can filter, sort and page the complete result.

Like every other statement in the API, a query reads the rows of one org only.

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

### Rule 4: queries read only exposed fields, and never write

**Rule.** A query never runs INSERT, UPDATE or DELETE, and it reads another context's table only through the columns that context exposes.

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

**Forbidden.** Reading columns the owner doesn't expose:

```sql
SELECT u.external_id, s.ip_address FROM users u JOIN ba_session s ON …
```

### The short rule for agents

> Commands stay inside one context and go through its domain. Queries may join across contexts, but only to the fields the owning context exposes, and they never write.

- A POST, PATCH or DELETE calls one context's command. That command writes only its own context's tables.
- A GET calls one query. The query may join any context's tables in SQL, selecting only the columns that context exposes.
- Queries contain no INSERT, UPDATE or DELETE.

## How this looks in the API

Giving every context a query side raises a few practical questions. How does a request get from the route to the database? Is there a plain list of each resource and then a second, enriched one? What are things called, and who is allowed to call a query?

### One version of each resource

There aren't two versions of each resource. The split follows the HTTP method instead: a GET goes to a query, and a POST, PATCH or DELETE goes to the service. Each GET endpoint returns whatever shape that resource should have for API callers, which is the enriched one, with the related data already joined in. So there's no separate "raw" list next to an "enriched" list.

Here's how it looks for the people in an org:

```
GET    /api/organizations/people             → route → organizations query listMembers    (one SQL statement with joins, returns MemberListItem[])
GET    /api/organizations/people/:orgUserId  → route → organizations query getMember      (returns MemberDetail)
POST   /api/organizations/invites            → route → organizations service createInvite → repository → aggregate
DELETE /api/organizations/people/:orgUserId  → route → organizations service removePerson → repository → aggregate
```

### Naming

- **Commands** are verbs about intent, like `createInvite`, `removePerson` and `setOrgRole`. They live on the service and usually return just the ID, or the result of a query read afterwards.
- **Queries** are `getX` and `listX`. They return DTOs named for the view, like `MemberListItem` and `MemberDetail`, not `OrgUser`.
- **Repositories** shrink to what commands need: `findById` to load an aggregate, `save`, and the odd lookup a command uses to check a rule. Their list and paging methods move into queries.

### Who calls a query

Queries aren't only for front ends. Anything outside the core that reads goes through queries, including the web app, the native apps, the SDK, the CLI and MCP.

The one thing that never uses them is domain code making a decision. If `removePerson` needs to check whether the person is the owner, it loads the aggregate through the repository, not a query's DTO. So the line isn't front end versus back end. It's reading to show versus reading to decide.

## Deletes

A foreign key between two contexts can cascade, and when the database deletes rows this way it is protecting the integrity of the data, not writing on behalf of another context. The command that deleted the parent still emits its own event.

What the foreign key should do depends on what the row means without its parent. A row that means nothing on its own should cascade, and a row that should outlive its parent should keep existing with its reference set to null. Use restrict only where the row has to stop the parent from being deleted.

## In short

Writes stay inside the context that owns the data, while reads may join across contexts to return complete rows.
