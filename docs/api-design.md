# API design: reads and writes across contexts

This page is here so that every endpoint in the API gets built the same way. The short version is that a context is the only one that writes to its own tables, but a read can join whatever tables it needs. Most of the mistakes we have had to undo came from applying the first half to reads as well, and the rest of this page explains where the line is.

Inside a context we separate writes from reads the way CQRS does, with commands for writes and queries for reads, although both work on the same database and the same tables.

## Writes

A context owns its tables, and nothing else writes to them. Every write goes through one of the context's own commands, because that is where the context checks its domain rules.

When a change in one context has to change something in another, the first context calls a command of the second and doesn't touch its tables. A row that needs to point at a record in another context stores that record's ID.

## Reads

Reads are allowed to cross the boundary that writes can't. A query that returns data to a caller, such as the list or detail endpoint of a REST resource, can join other contexts' tables in the same SQL statement, so each row comes back with the related data already in it. A list of comments joins each author's name and avatar this way, and a member list joins each person's profile.

Because the join happens in the database, a query doesn't have to fetch IDs and look the rest up through another context's service just to respect a context boundary, and the database can filter, sort and page the complete result.

A query still never writes, and it joins only the data that the owning context makes available to other contexts. It also doesn't work out for itself what that data means, so a query that needs to know whether someone has access uses the rule entitlements defines and doesn't derive access from the grant rows. Like every other statement in the API, a query reads the rows of one org only.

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
