# Headless LMS core API: design principles

## 1. Purpose

Headless LMS is a backend. People build their own frontends on its API, and the apps that ship with it use that same API.

This document is the source of truth for how the API writes and reads data across contexts. It doesn't define which contexts exist, which tables each owns, or any domain rule. Those are in `docs/architecture.md` and the domain docs under `docs/domain/`.

If the code disagrees with a rule in §5, the code is wrong.

## 2. Architecture: DDD and hexagonal, with CQRS inside each context

**Headless LMS is DDD and hexagonal. Inside each context, the API follows CQRS in a light form: one database and one set of tables, with separate paths for writes and reads.**

CQRS doesn't replace the architecture or add a layer to it. It is a pattern used inside each DDD context, and it is built with hexagonal ports and adapters.

| Layer | Question | In Headless LMS |
| --- | --- | --- |
| **DDD** | How is the system split? | Into bounded contexts. Each context owns its tables and the domain rules about them. There are no aggregate classes. An entity is plain data, and the context's commands check the domain rules. |
| **Hexagonal** | How does the core connect to the outside? | The core defines ports, which are interfaces. Adapters implement them or call them. Driving adapters call into the core: HTTP routes, MCP tools, jobs, automations and CLI commands. Driven adapters are called by the core: the database, the auth provider, storage and email. |
| **CQRS (light)** | How do writes and reads work inside a context? | Writes are commands and reads are queries. Both use the same database and the same tables. |

## 3. Terms

- **Context.** A bounded context, such as organizations, content or entitlements.
- **Command.** A write. It changes its own context's tables, through that context's repository.
- **Query.** A read that returns data through the API.
- **Repository.** The methods a context uses to read and write its own tables.

## 4. The design

**Each context owns its tables and is the only one that writes to them.**

**A query may join another context's tables directly.** Each row comes back with the related data already in it.

`docs/architecture.md` and the domain docs may still describe the earlier rule, under which a context read another context's data only through that context's service. A list that needed another context's data fetched IDs, looked the rest up through that service, and merged the results in code. For queries, this document replaces that rule. Writes are unchanged.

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
  READ["Query implementation: joins other contexts' tables"]
  DB[("Database")]
  CALLERS -->|changes data| CMD
  CALLERS -->|reads data| QRY
  CMD --> REPO
  QRY --> READ
  REPO --> DB
  READ --> DB
```

## 5. The rules

1. **A context is the only writer of its tables.** A command changes only its own context's tables, through its repository. To change another context's data, it calls that context's command.
2. **A query may join other contexts' tables directly.** It returns each row with the related data already joined in. It doesn't look that data up by ID through another context's service, and it doesn't join, sort or page in code. Filtering, search, sorting and paging happen in the database.
3. **A query never writes.**
4. **A query lives in the context that owns the rows it lists.**
5. **Nothing is added to the API to fit a screen.** When a caller needs something the API lacks, the command or query is added to the owning context, where every caller can use it.

**The short rule for agents.** A context is the only writer of its tables. A query may join other contexts' tables directly, so that each row carries its related data, and it never writes.
