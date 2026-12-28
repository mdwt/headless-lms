---
"@headless-lms/adapter-db": patch
---

A unit of work started while another one is open on the same database joins its transaction instead of opening a second one. Everything inside commits once at the end of the outer unit, and a failure in any of them rolls back all of it, outbox events included, even when the outer work catches the inner error. Repositories built on the `createDb` database read and write through that open transaction, so they see its uncommitted rows. Work that is not nested still gets its own transaction.
