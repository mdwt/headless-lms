---
"@headless-lms/adapter-auth": patch
---

Changing a password now ends every outstanding password reset link of that account, both when the password is reset with one of the links and when a signed-in person changes it. Before, an older link kept working until its hour was over. Sign-in links aren't affected.
