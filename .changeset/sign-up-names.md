---
"@headless-lms/core": patch
"@headless-lms/server": patch
---

Signing up no longer drops words from a person's name. A person who was invited and signs up with the name of the invite keeps the first and last name the invite gave them. Any other name is split after its first word, and everything that follows is the last name. Names that were cut before stay as they are.
