# API design: reads and writes across contexts

Headless LMS is built with DDD and hexagonal architecture. Contexts, their tables and their domain rules are described in `docs/architecture.md` and the domain docs. This page covers one thing: how the API reads and writes data that belongs to more than one context.

## Writes

Each context owns its tables. Only that context writes to them, through its own commands, and its domain rules are checked there.

When a change in one context needs a change in another, it calls that context's command. It never writes to the other context's tables.

Contexts refer to each other's records by ID.

## Reads

A read that returns data to a caller, such as a list or detail endpoint in the REST API, may join tables from other contexts in the same SQL to enrich the result. For example, a list of comments joins the author's name and avatar, and a member list joins each person's profile.

There's no need for ID lookups, extra round trips or in-memory joins just to respect a context boundary. Filtering, sorting and paging happen in the database.

A read never writes, and it uses only data the owning context makes available. It doesn't reinterpret that data, for example by working out access itself instead of using the rule the owning context defines. Every read is scoped to the org.

## Deletes

Foreign keys between contexts may cascade. Use cascade for rows that mean nothing without the parent, and set null or restrict where the row should outlive it. A cascade protects data integrity; it isn't a write by another context, and the command that deleted the parent still emits its event.

## In short

Writes stay inside the owning context. Reads may join across contexts to return complete data.
