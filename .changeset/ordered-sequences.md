---
"@headless-lms/adapter-db": minor
---

Two writes at the same time can no longer give two modules, spaces, space topics, space links, download files or event files the same position. Each create, delete, move and reorder locks the parent first.

Migration 0036 adds a unique constraint on the position within the parent for the six tables. It first renumbers the collections from 0 in the order the API already lists them, so an installation that holds duplicate positions migrates without a manual fix.
