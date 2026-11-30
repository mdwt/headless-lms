# Headless LMS core API: design principles

## 1. Purpose and scope

Headless LMS is a backend. People build their own frontends on its API, and the apps that ship with it use that same API. The API is designed from the domain model, so whatever one client can do, every other client can do the same way.

This document is the source of truth for how the API is designed.

It doesn't define which contexts exist, which tables each owns, what crosses between them, or any domain rule. Those are in `docs/architecture.md` and in each domain doc under `docs/domain/`, especially its Boundaries section. Permission checks, access decisions and file links are domain rules too. They are defined in the domain docs, not here.

Everything binding is in §4. §5 traces two requests through the rules as examples. The examples are not rules. If the code disagrees with a rule, the code is wrong.

## 2. Architecture: DDD and hexagonal, with CQRS inside each context

**Headless LMS is DDD and hexagonal. Inside each context, the API follows CQRS in a light form: one database and one set of tables, with separate paths for writes and reads.**

CQRS doesn't replace the architecture or add a layer to it. It is a pattern used inside each DDD context, and it is built with hexagonal ports and adapters.

| Layer | Question | In Headless LMS |
| --- | --- | --- |
| **DDD** | How is the system split? | Into bounded contexts. Each context owns its data and the domain rules about it. There are no aggregate classes. An entity is plain data, and the context's commands check the domain rules. |
| **Hexagonal** | How does the core connect to the outside? | The core defines ports, which are interfaces. Adapters implement them or call them. Driving adapters call into the core: HTTP routes, MCP tools, jobs, automations and CLI commands. Driven adapters are called by the core: the database, the auth provider, storage and email. |
| **CQRS (light)** | How do writes and reads work inside a context? | A **command** is a write. It goes through the context's domain rules and changes the context's data in one unit of work, a single database transaction that also saves the command's events. A **query** is a read. It returns data to a caller and doesn't go through the domain. Both use the same database and the same tables. |

### Every context has a command side and a query side

**The command side changes the context's own data.** A command works only on the context's own tables, through its repository. It never touches another context's tables.

**The query side reads, and it may join other contexts' tables directly.** A query doesn't go through the other contexts' commands or domain code. It joins their tables in the database and returns each row with the related data already in it. It reads only the data each context exposes.

Take one REST resource, a grant of access. Its row holds the ID of a person and the ID of a course, and both belong to other contexts.

| Request | Side | What runs | What it touches |
| --- | --- | --- | --- |
| `POST`, create a grant | command | the entitlements command, through the entitlements repository | the grants table only |
| `PATCH`, change a grant | command | the same | the grants table only |
| `DELETE`, remove a grant | command | the same | the grants table only |
| `GET`, one grant | query | the entitlements query | the grants table, joined to the person's name from organizations and the course's title from content |
| `GET`, a list of grants | query | the entitlements query | the same joins, with filtering, sorting and paging in the database |

The three writes store IDs. The two reads return the name and the title those IDs point to, because the query joined them in.

```mermaid
flowchart LR
  CALLERS["Callers: HTTP routes, MCP tools, jobs, automations"]
  subgraph CONTEXT["One context in the core"]
    CMD["Command: checks domain rules, writes"]
    QRY["Query: returns data"]
  end
  REPO["Repository: the context's own tables"]
  READ["Query implementation: joins exposed data"]
  DB[("Database")]
  CALLERS -->|changes data| CMD
  CALLERS -->|reads data| QRY
  CMD --> REPO
  QRY --> READ
  REPO --> DB
  READ --> DB
```

## 3. Terms

Context, command and query are defined in §2. The rules also use these terms.

- **Caller.** Anything that calls into the core. Callers are the driving adapters in §2.
- **Public interface.** The commands and read methods of a context that other contexts may call. `docs/architecture.md` calls this the context's public service.
- **Entity type.** A plain type for one row of a context's table, with no methods.
- **Resource.** What the API returns from a query. In code it is a DTO, a plain object.

## 4. The rules

**Summary.** A context owns its data. Only its commands change that data, and the rules for what the data means are defined only in that context. A query in any context may read other contexts' data, but only the data each context exposes.

### Commands

1. **A command writes only its own context's data.** It changes only the tables its context owns, in one unit of work, and saves the events it raises in that same unit of work.
2. **A command checks its domain rules against its own rows.** It reads those rows through its own repository, takes the locks the rules need, checks the rules, and then writes. It never checks a rule against a query's result. Database constraints back up the hard rules when a check is missed or two requests race.
3. **A command reaches another context through that context's public interface.** To change the other context's data, it calls that context's command. To use the other context's data, it calls a read method. Where the other context has a rule over that data, the command calls the method that applies the rule and doesn't recompute the rule from fields. Each domain doc's Boundaries section describes what crosses.
4. **A command returns at most the ID of what it created.** The result is read with a query.
5. **A repository serves commands only.** It has row-level methods on its own context's tables. It has no list or paging methods and builds nothing for callers. Those are queries.

### Queries

6. **A query returns data to a caller and makes no business decisions.** It returns a resource. Paging, filtering, search and sorting happen in the database. A query never writes.
7. **A query belongs to the context whose rows it lists or counts.** It may join other contexts' data in SQL.
8. **A query reads another context's data only through what that context exposes.** That is a set of fields and shared subqueries. People in an org are read only through what organizations exposes. Data kept by the auth provider is never exposed to queries.
9. **A rule that several queries need has one definition.** The context that owns the rule, such as who can open what, exposes it once. No other query re-derives it. There are no database views.
10. **A query is scoped to one org.** Each org-scoped table in a statement is filtered or joined on its org. A query never returns or joins rows from another org.
11. **Reporting holds only the queries no context owns.** A query goes to reporting when its figures come from several contexts and none of them is the subject. Reporting owns no tables, and no context imports it. Reporting isn't the only place that reads across contexts, because any context's query may.
12. **The same data has one query and one shape.** A query returns each row with the data it needs from other contexts already joined in, such as a name or a title. There is no second query that returns the same rows with only IDs.

### Callers

13. **A caller that changes data calls a command, and a caller that reads data calls a query.** This holds for every caller, whether an HTTP route, an MCP tool, a job or an automation.
14. **Nothing is added to the API to fit a screen.** When a caller needs something the API lacks, the command or query is added to the owning context, where every caller can use it.
15. **Member and admin are route groups, not contexts.** A route group calls the owning context's commands and queries.
16. **The org comes from the caller's session or API key.** It is never part of the path.

### References between contexts

17. **Contexts refer to each other by ID.** An entity type holds another context's ID, never its object. Foreign key constraints on those IDs are allowed. They give the referring context no right to write the referenced table.
18. **Foreign keys may cascade across contexts.** A cascade is integrity, not a write by the deleting context.
    - A row that means nothing without its parent cascades. Every org-scoped row cascades with its org.
    - A row that outlives its parent keeps a null reference. Only the reference is cleared, never the row's org.
    - A delete is blocked only when the parent must not be deleted while the row exists. The command that deletes the parent checks this first and returns a clear error.
    - The deleting command's event covers every row that cascaded or was set null. Consumers handle it as the deletion of those rows. No other event is raised for them.
    - State that isn't a row, such as stored files, scheduled runs, auth records and credentials, is removed by the context that owns it when it handles the parent's event.

### Naming

19. **Commands are verbs, and queries are `getX` or `listX`.** A command is named for its intent. A query is `getX` for one item and `listX` for a list. DTOs are named for the resource they describe, never for the entity type. Repository methods are named for what they do to their own rows.

### Enforcement

20. **The rules are enforced at build time.** Exports, lint and CI enforce them. There are no runtime checks for them.

**The short rule for agents.** A command writes only its own context's data, in one unit of work. To use or change another context's data, it calls that context's public interface. A query may join across contexts, but only to what each context exposes, within one org, and it never writes. A command or query that is missing is added to the owning context for every caller, never to one caller.

## 5. Examples

Two requests, traced from the endpoint to the database. Names are illustrative.

### A command: give a person access to a course

1. **Endpoint.** `POST /api/entitlements` validates the body and calls the entitlements command `grant`. It does nothing else (rule 13). The org comes from the session (rule 16).
2. **Other context.** `grant` calls content's public interface to confirm the course exists (rule 3).
3. **Own rows.** Inside one unit of work, it reads the person's existing grant through the entitlements repository and checks its domain rules against that row (rule 2).
4. **Write.** It writes the grant to its own table and saves its event in the same unit of work (rule 1).
5. **Result.** It returns the grant's ID (rule 4).

### A query: list the people who have access to a course

1. **Endpoint.** `GET /api/entitlements?contentId=…` validates the parameters and calls the entitlements query `listGrants` (rule 13).
2. **Owner.** The rows listed are grants, so the query belongs to entitlements (rule 7).
3. **Read.** One statement, scoped to the org (rule 10), reads the grants and joins the course title from what content exposes and each person's name from what organizations exposes (rule 8). Search, sort and paging run in that statement (rule 6).
4. **Result.** It returns a page of grant resources. Each already carries the course title and the person's name (rule 12).
