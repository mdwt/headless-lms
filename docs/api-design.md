# API design: reads and writes across contexts

This document describes how the core API is designed. Read it next to docs/architecture.md.

Headless LMS follows DDD and a hexagonal architecture, and `docs/architecture.md` and the domain docs describe the contexts and the rules each one enforces. 

This doc is here to clarify how Writes and Reads are done in a domain, so that every endpoint in the API gets built the same way. A context is the only one that writes to its own tables, but a read can join whatever tables it needs. Most of the mistakes we have had to undo came from applying the first half to reads as well.

Inside a context we separate writes from reads the way CQRS does, with commands for writes and queries for reads, although both work on the same database and the same tables.
## 2. Architecture: DDD + hexagonal, with CQRS inside each context

**Headless LMS is DDD + hexagonal. Within each context, the API follows CQRS (light: same database and tables, separate command and query paths).**

CQRS doesn't replace or add to the architecture. It is a named pattern used inside each DDD context, and it is built with hexagonal ports and adapters.

| Layer | Answers | In Headless LMS |
| --- | --- | --- |
| **DDD** | How is the system split? | Bounded contexts: identity, organizations, content, entitlements, progress, discussion, assets, automations, integrations and reporting. Each context owns a fixed set of Postgres tables (§3) and its aggregates (§4). |
| **Hexagonal** | How does each context connect to the outside? | The core defines **ports**, which are TypeScript interfaces. **Adapters** implement them or call them. **Driving adapters** call into the core: HTTP routes, the CLI, MCP and workers. **Driven adapters** are called by the core: the database adapter (repositories and queries), Better Auth, storage and email. |
| **CQRS (light)** | How do reads and writes work inside a context? | **Commands** go through the domain: service → repository port → aggregate → save. **Queries** go straight to SQL through a query port and return DTOs. Both use the same database and the same tables. |

```mermaid
flowchart LR
  subgraph DRIVING["Driving adapters"]
    HTTP["HTTP routes (Fastify)"]
    CLI["CLI / MCP / workers"]
  end
  subgraph CORE["Core: one bounded context, e.g. organizations"]
    direction TB
    subgraph CMD["CQRS command side"]
      SVC["Service: inviteMember, removeMember, changeRole"] --> AGG["Aggregate: Organization (rules)"]
      SVC --> RP["Repository port: findById, save"]
    end
    subgraph QRY["CQRS query side"]
      QP["Query port: listMembers, getMember"]
    end
  end
  subgraph DRIVEN["Driven adapters"]
    DBR["DB adapter: repository impl (own tables only)"]
    DBQ["DB adapter: query impl (SQL, joins allowed)"]
    BA["Better Auth adapter"]
  end
  PG[("Postgres, public schema")]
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

**Queries** only read, like "list team members with names". They have no rules to protect, so they don't need aggregates. They can be one SQL query that joins whatever it needs and returns a flat DTO shaped for the screen.

In practice, the light version is just that split in the same database, with the same tables.


## 4. Data, aggregate, DTO, resource

In this document, an **aggregate** is the business data a context owns and enforces its rules on, like a member or an enrollment. It doesn't have to be a class with methods in the code. It's whatever a command loads to make a business decision and then saves. 

A **DTO** is a read-only copy of data shaped for a caller, like a row in a member list with a name and photo joined in. You can show a DTO, but you can't save it, and you can't make a business decision from it. To change something, load the aggregate through its context's command.

| Term | What it is | Side | Example |
| --- | --- | --- | --- |
| **Data** | Rows in a context's tables | both | An `org_users` row |
| **Aggregate** | A TypeScript domain object built from one context's rows, with methods that enforce its rules. Loaded and saved only through its repository. | command | `Organization` |
| **DTO** | A plain object returned by a query. No methods. It may join several contexts' exposed fields. It is never saved. | query | `MemberListItem` |
| **Resource** | What the HTTP API returns at a URL: a DTO serialized to JSON | API | `GET /orgs/:orgId/members/:orgUserId` → `MemberDetail` |

An aggregate never leaves the core. The API returns only DTOs, as resources.



## Writes

Headless-lms has defined domains (contexts) that encapsulates business functions. Following the DDD design system, a context owns its tables, and nothing else writes to them. This ensures that business rules are owned by a context, making it easier to understand, extend and argue about. 

When a change in one context has to change something in another context, the first context doesn't mutate  the records of the other context - it calls a command (a.k.a. service implementation, interface) of the second. This is standard DDD rules and nothing new here.

## Reads

This Reads are allowed to cross the boundary that writes can't. A query that returns data to a caller, such as the list or detail endpoint of a REST resource, can join other contexts' tables in the same SQL statement, so each row comes back with the related data already in it. Examples of this is a list of comments that joins each author's name and avatar this way, or a a member list that joins each person's profile details like name and photo.

Because the join happens in the database, a query doesn't have to fetch IDs and look the rest up through another context's service just to respect a context boundary, and the database can filter, sort and page the complete result.

The important fact here is that a query never writes any data, and it doesn't own any business rules. A query joins data to provide the caller with the data it needs. This means a query doesn't work out for itself what that data means, any business rules must be done through the domai ports (i.e. service implementation), which makes it paramount to know when a query is a simple data display query, or a 
lookup or query to check rules.

A good example to illustrate the difference is finding a resource by ID to check rules in a business process, and finding a resource by Id to display details in a client app:

`repository.findById` is on the write side. It returns the aggregate, the domain object with its rules, so a command can change it and save it. Nothing outside the core ever sees it.

`queries/getMember` is on the read side. It returns a DTO for showing, usually joined with names and so on, and it can never be saved back.

Like every other statement in the API, a query reads the rows of one org only.

## Example: one REST resource

Take a grant of access. A grant row holds the ID of a person and the ID of a course, and both of those belong to other contexts.

| Request | What runs | What it touches |
| --- | --- | --- |
| Create, change or delete a grant (`POST`, `PATCH`, `DELETE`) | a command in entitlements, working through its repository | the grants table only |
| Get one grant or list grants (`GET`) | a query in entitlements | the grants table, joined to the person's name from organizations and the course's title from content |

The writes only ever store IDs. The reads return the name and the title behind those IDs because the query joined them in.

## Deletes

A foreign key between two contexts can cascade, and when the database deletes rows this way it is protecting the integrity of the data, not writing on behalf of another context. The command that deleted the parent still emits its own event.

What the foreign key should do depends on what the row means without its parent. A row that means nothing on its own should cascade, and a row that should outlive its parent should keep existing with its reference set to null. Use restrict only where the row has to stop the parent from being deleted.

## In short

Writes stay inside the context that owns the data, while reads may join across contexts to return complete rows.
