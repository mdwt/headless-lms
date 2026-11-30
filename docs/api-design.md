# Headless LMS core API: design principles

## 1. Purpose and scope

The core API is what everything else is built on: the admin and member apps, any frontend someone writes on their own stack, integrations and agents. It is designed from the domain and not from any one of them, so that all of them use the same commands, queries and resources, and none needs anything added for it.

This document is the source of truth for that design: how commands, queries and resources are built.

It doesn't define which contexts exist, which tables each owns, what crosses between them, or any domain rule. Those are in `docs/architecture.md` and in each domain doc under `docs/domain/`, especially its Boundaries section. Permission checks are defined in `docs/domain/organizations.md`, not here.

Everything binding is in §4. If the code disagrees with a rule, the code is wrong.

## 2. Architecture: DDD and hexagonal, with CQRS inside each context

**Headless LMS is DDD and hexagonal. Inside each context, the API follows CQRS in a light form: one database and one set of tables, with separate paths for writes and reads.**

CQRS doesn't replace the architecture or add a layer to it. It is a pattern used inside each DDD context, and it is built with hexagonal ports and adapters.

| Layer | Question | In Headless LMS |
| --- | --- | --- |
| **DDD** | How is the system split? | Into bounded contexts. Each context owns its data and the domain rules about it. |
| **Hexagonal** | How does the core connect to the outside? | The core defines ports, which are interfaces. Adapters implement them or call them. Driving adapters call into the core: HTTP routes, MCP tools, jobs, automations and CLI commands. Driven adapters are called by the core: the database, the auth provider, storage and email. |
| **CQRS (light)** | How do writes and reads work inside a context? | A **command** is a write. It goes through the context's domain rules and changes the context's data in one unit of work. A **query** is a read. It returns data to a caller and doesn't go through the domain. Both use the same database and the same tables. |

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

- **Context.** A bounded context, such as organizations, content or entitlements. The list and what each owns are in `docs/architecture.md` and the domain docs.
- **Caller.** Anything that calls into the core: an HTTP route, an MCP tool, a job, an automation or a CLI command. Callers are driving adapters.
- **Endpoint.** One entry point of a caller, such as one HTTP route or one MCP tool.
- **Public interface.** The commands and read methods of a context that other contexts may call. `docs/architecture.md` calls this the context's public service.
- **Command.** The write side. A method on a context's public interface that changes that context's data.
- **Query.** The read side, and only that: a read that returns data to a caller. A permission check, an access decision or signing a file link is not a query, even when it runs SQL. Those are outside this document.
- **SQL** and **statement** mean reads and writes at the database level. A **subquery** is SQL that statements join. Neither is a query in the CQRS sense.
- **Entity type.** A plain type for one row of a context's table, with no methods.
- **DTO.** A plain object a query returns. A **resource** is a DTO as the API returns it.
- **Repository.** Row-level methods a context uses on its own tables to carry out its commands.
- **Unit of work.** One database transaction. Its events are saved to the outbox in the same transaction.
- **Domain rule.** A check a command runs before it writes. Domain rules are defined in the domain docs. A database constraint is the backstop for a hard rule if a check is missed or two requests race.

## 4. The rules

**Summary.** The API is designed from the domain, never from a screen. A context owns its data. Only its commands change that data, and the rules for what the data means are defined only in that context. It exposes the data other contexts may read, and they read nothing else.

### The API follows the domain

1. **The API is designed from the domain, never from a screen.** A command exists because a context has that operation. A query exists because a context has that data. Nothing is added to the API to fit a screen, a client or one caller.
2. **Callers hold no logic.** An endpoint validates its input and calls a command or a query. It never chains commands and never assembles a result from several queries. Every caller follows the same rules, and callers never use repositories or tables. When the API lacks something a caller needs, the command or query is added to the owning context, where every caller can use it.
3. **A resource has one shape.** The shape comes from the domain data it holds. There is no raw and enriched pair, and no variant for a screen or a caller.
4. **A list is narrowed with parameters, not with new queries.** A different filter, search, sort or page of the same data is a parameter of the existing query.

### Data and contexts

5. **Commands write only their own context's data.** A command changes only the tables its context owns, inside one unit of work, and saves the events it raises in that same unit of work. To change another context's data, it calls that context's command.
6. **Contexts refer to each other by ID.** An entity type holds another context's ID, never its object. Foreign key constraints on those IDs are allowed. They give the referring context no right to write the referenced table.
7. **A query returns data to a caller and makes no business decisions.** It may join several contexts' data in SQL and returns a DTO. Paging, filtering, search and sorting happen in the database.
8. **A query reads only what the owner exposes, and never writes.** Another context's data is read only through the fields and shared subqueries its owner exposes. People in an org are read only through what organizations exposes. Data kept by the auth provider is never exposed to queries.
9. **Foreign keys may cascade across contexts.** A cascade is integrity, not a write by the deleting context.
   - A row that means nothing without its parent cascades. Every org-scoped row cascades with its org.
   - A row that outlives its parent keeps a null reference. Only the reference is cleared, never the row's org.
   - A delete is blocked only when the parent must not be deleted while the row exists. The command that deletes the parent checks this first and returns a clear error.
   - The deleting command's event covers every row that cascaded or was set null. Consumers handle it as the deletion of those rows. No other event is raised for them.
   - State that isn't a row, such as stored files, scheduled runs, auth records and credentials, is removed by the context that owns it when it handles the parent's event.
10. **Every query and every join is scoped to one org.** Each org-scoped table in a statement is filtered or joined on its org. A query never returns or joins rows from another org.

### Crossing contexts

11. A context uses another only through that context's public interface (`docs/architecture.md`). Each domain doc's Boundaries section describes what crosses.
    - To change another context's data, a command calls that context's command.
    - To use another context's data, a command calls a read method on that context's public interface. Where that context has a rule over the data, the command calls the method that applies the rule. It never recomputes the rule from fields.
    - To return data to a caller, use a query (rules 7 and 8).

### Commands

12. A command runs in one unit of work. It reads the rows its domain rules depend on through its own repository, takes the locks those rules need, checks them, writes, and appends its events. It may call other contexts' read methods and commands (rule 11).
13. A command returns at most the ID of what it created. The result is read with a query.
14. Domain code never uses a query. It reads its own rows through its repository and other contexts' data through their public interfaces.
15. Repositories have row-level methods on their own context's tables only. They have no list or paging methods, and nothing that builds data for callers; those are queries.

### Queries

16. A rule that other contexts' queries need, such as who can open what, has one owner and one definition. It is not re-derived anywhere else. There are no database views.
17. The API returns only DTOs, never entity types.

### Callers

18. The org comes from the caller's session or API key, never from the path.

### Reporting

19. A query belongs to the context whose data is its subject: the rows it lists or counts. Other contexts' exposed fields may be joined in. Reporting holds a query only when its figures come from several contexts and none of them is the subject.
20. Reporting owns no tables. No context imports reporting. Reporting is not the only place that reads across contexts; any context's query may, under rules 7, 8 and 10.
21. Member and admin are route groups, not contexts. A route group calls the owning context's commands and queries. It adds no command, query or resource shape of its own.

### Naming

22. Commands are named for the intent, as verbs. Queries are `getX` for one item and `listX` for a list. DTOs are named for the resource they describe, never for the entity type. Repository methods are named for what they do to their own rows.

### Enforcement

23. The rules are enforced at build time, through exports, lint and CI. There are no runtime checks for them.

**The short rule for agents.** Nothing is added to the API to fit a screen: a command or a query exists because a context has that operation or that data, and every caller uses the same one. A command writes only its own context's data, in one unit of work. To use another context's data, it calls that context's public interface. To change another context's data, it calls that context's command. A query may join across contexts, but only to what the owner exposes, within one org, and it never writes.
