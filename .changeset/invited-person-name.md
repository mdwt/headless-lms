---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
---

An invited person is shown in the organization by the first and last name given on their invite, before they accept: in the people list and search, on learners, members, attendees and comment authors. Only the invite's name is shown, never a name the person set on an existing account. Resending an invite keeps its name, and a new invite with a name replaces it. Once the person is active, their own profile name applies. Adds the nullable `first_name` and `last_name` columns to `invites` (migration `0031_invite_name`).
