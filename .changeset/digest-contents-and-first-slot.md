---
"@headless-lms/core": patch
"@headless-lms/adapter-email-templates": patch
---

The digest of a community leaves out the reader's own posts, and goes out at the first slot after it is turned on.

- A member no longer finds their own posts in the digest, and gets no digest when nothing else was published. The mail now opens with "The latest posts from other members."
- A digest that is turned on less than an hour before its time is sent at that time. A digest never covers more than one day, or one week for a weekly one, so turning it off and on again doesn't bring back old posts.
