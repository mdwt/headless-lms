# Headless LMS core API: design principles

## 1. Purpose and scope

This document is the source of truth for how commands and queries are built in the core API. It doesn't define which contexts exist, which tables each owns, what crosses between them, or any domain rule. Those are in `docs/architecture.md` and in each domain doc under `docs/domain/`, especially its Boundaries section. Permission checks are defined in `docs/domain/organizations.md`, not here.

Everything binding is in §3. The other sections explain terms and give examples. An example is marked **Example (illustrative)**. It uses target names, not necessarily names in the code, and it is not a rule. If an example and a rule disagree, the rule wins. If the code disagrees with a rule, the code is wrong.

## 2. Terms

Headless LMS is DDD and hexagonal. Each bounded context follows CQRS in a light form: one database and one set of tables, with separate paths for writes and reads.

- **Context.** A bounded context, such as organizations, content or entitlements. The list and what each owns are in `docs/architecture.md` and the domain docs.
- **Caller.** Anything that calls into the core: an HTTP route, an MCP tool, a job, an automation or a CLI command. Callers are driving adapters.
- **Public interface.** What a context offers other contexts: its commands, and read methods that return values. `docs/architecture.md` calls this the context's public service.
- **Command.** The write side. A method on a context's public interface that changes that context's data.
- **Query.** The read side, and only that: a read that returns data to a caller. A permission check, an access decision or signing a file link is not a query, even when it runs SQL. Those are outside this document.
- **SQL** and **statement** mean reads and writes at the database level. A **subquery** is SQL that statements join. Neither is a query in the CQRS sense.
- **Entity type.** A plain type for one row of a context's table, with no methods.
- **DTO.** A plain object a query returns. A **resource** is a DTO as the API returns it.
- **Repository.** Row-level methods a context uses on its own tables to carry out its commands.
- **Unit of work.** One database transaction. Its events are saved to the outbox in the same transaction.
- **Domain rule.** A check a command runs before it writes. Domain rules are defined in the domain docs. A database constraint is the backstop for a hard rule if a check is missed or two requests race.

## 3. The rules

**Summary.** A context owns its data. Only it changes that data, only it decides what the data means, and it decides which fields it exposes. Other contexts read only what it exposes.

### Data and contexts

1. **Commands write only their own context's data.** A command changes only the tables its context owns, inside one unit of work, and saves the events it raises in that same unit of work. To change another context's data, it calls that context's command.
2. **Contexts refer to each other by ID.** An entity type holds another context's ID, never its object. Foreign key constraints on those IDs are allowed. They give the referring context no right to write the referenced table.
3. **A query returns data to a caller and makes no business decisions.** It may join several contexts' data in SQL and returns a DTO. Paging, filtering, search and sorting happen in the database.
4. **A query reads only what the owner exposes, and never writes.** Another context's data is read only through the fields and shared subqueries its owner exposes. People in an org are read only through what organizations exposes. Data kept by the auth provider is never exposed to queries.
5. **Foreign keys may cascade across contexts.** A cascade is integrity, not a write by the deleting context.
   - A row that means nothing without its parent cascades. Every org-scoped row cascades with its org.
   - A row that outlives its parent keeps a null reference. Only the reference is cleared, never the row's org.
   - A delete is refused only when the parent must not go while the row exists, and the command deleting the parent refuses first with a clear error.
   - The deleting command's event stands for every row that cascaded or was set null. Consumers treat it that way. No other event is raised for those rows.
   - State that isn't a row, such as stored files, scheduled runs, auth records and credentials, is removed by the context that owns it when it handles the parent's event.
6. **Every query and every join is scoped to one org.** Each org-scoped table in a statement is filtered or joined on its org. A query never returns or joins rows from another org.

### Crossing contexts

7. A context uses another only through that context's public interface (`docs/architecture.md`). The facts that may cross are listed in each domain doc's Boundaries section.
   - To change another context's data, a command calls that context's command.
   - To use a fact another context owns, a command calls a read method on that context's public interface. The method returns values, such as a status, a number or a boolean, never records or entity types.
   - To return data to a caller, use a query (rules 3 and 4).

### Commands

8. A command runs in one unit of work. It reads the rows it decides on through its own repository, takes the locks its domain rules need, checks those rules, writes, and appends its events. It may call other contexts' read methods for their facts and their commands to change their data (rule 7).
9. A command returns at most the ID of what it created. To show the result, the caller runs a query.
10. Domain code never uses a query. It reads its own rows through its repository and other contexts' facts through their public interfaces.
11. Repositories have row-level methods on their own context's tables only. They have no list or paging methods, and nothing that builds data for callers; those are queries.

### Queries and resources

12. A rule that other contexts' queries need, such as who can open what, has one owner and one definition. Nobody else re-derives it. There are no database views.
13. The API returns only DTOs. Entity types never leave the core.
14. A resource has one shape. There is no raw and enriched pair. A second shape is added only when a caller needs a different one.

### Callers

15. Every caller follows the same rules. A caller that changes data calls a command. A caller that returns data calls a query. Callers never use repositories or tables.
16. The org comes from the caller's session or API key, never from the path.

### Reporting

17. A query belongs to the context whose data is its subject: the rows it lists or counts. Other contexts' exposed fields may be joined in. Reporting holds a query only when its figures come from several contexts and none of them is the subject.
18. Reporting owns no tables. No context imports reporting. Reporting is not the only place that reads across contexts; any context's query may, under rules 3, 4 and 6.
19. Member and admin are route groups, not contexts. A route group calls the owning context's query.

### Naming

20. Commands are named for the intent, as verbs. Queries are `getX` for one item and `listX` for a list. DTOs are named for the resource they describe, never for the entity type. Repository methods are named for what they do to their own rows.

### Enforcement

21. The rules are enforced at build time, through exports, lint and CI. There are no runtime checks for them.

**The short rule for agents.** A command writes only its own context's data, in one unit of work. To use another context's fact, it calls a read method on that context's public interface. To change another context's data, it calls that context's command. A query may join across contexts, but only to what the owner exposes, within one org, and it never writes.

## 4. Examples (illustrative)

Target names. Each example shows one rule.

**Rule 1.** Inviting someone needs a person in identity and an org user and an invite in organizations. Organizations' `createInvite` calls identity's command to create the person, then writes its own org user and invite in one unit of work, with its events.

Forbidden: organizations' code inserting into identity's `users` table, or entitlements' code updating an org user's status.

**Rule 2.**

```ts
type Comment = { orgUserId: string | null; /* … */ };  // allowed: an ID
type Comment = { author: OrgUser; /* … */ };            // forbidden: another context's entity
```

**Rule 3.** Forbidden: loading every person in the org through services, then sorting and paging the list in memory.

**Rule 4.** A discussion query that lists comments joins organizations' exposed people read for the author's name and photo. It never joins identity's tables.

**Rule 5.** Removing a person deletes their org user. Their grants and role assignments cascade. Rows the domain docs say outlive the person, such as their comments, keep a null author reference. The removal's event stands for all of it.

**Rule 6.** Each org-scoped table in a statement is filtered or joined on its org ID, and a join on a composite key that starts with the org ID carries the org with it.

**Rule 7.** When a person registers for an event, entitlements' grant command calls content's read method for the event's published state and capacity, applies its own domain rules, and writes its own grant. The registration rules are in the entitlements and content domain docs.

**Rules 8 and 10.** A command that refuses to remove the owner reads the person's role rows through its own repository inside the unit of work. It doesn't read a query's DTO to decide.

**Rule 9.** `createInvite` returns the invite's ID. The caller then runs `getMember` to show the person.

**Rule 12.** Who can open what is entitlements' rule. Every query that needs it, in any context, uses the one definition entitlements exposes.

**Rule 16.** `GET /api/organizations/people/:orgUserId`. The org comes from the session, so there is no org ID in the path.

**Rule 17.** The org overview counts content and grants, and neither is its subject, so it is a reporting query. A course's learners are grants, so that list is an entitlements query, with progress joined in.

**Rule 20.** Commands: `createInvite`, `removePerson`, `grant`, `restore`. Queries: `listMembers`, `getMember`. DTOs: `MemberListItem`, `MemberDetail`, never `OrgUser`.
