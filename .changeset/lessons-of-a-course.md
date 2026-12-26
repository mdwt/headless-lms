---
"@headless-lms/adapter-db": minor
---

The course list, a course and a person's course progress find the lessons of a course through an index, where they used to read every lesson of the organization once for each course. The course list computes progress only for the courses on the page, unless the call filters or sorts by progress.

Migration `0037_lessons_of_a_course` adds two indexes on `activities`. Run the migrations with this update.
