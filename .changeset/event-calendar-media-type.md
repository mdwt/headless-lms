---
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

The OpenAPI spec declares the 200 response of `getEventCalendar` (`GET /api/events/{eventId}/calendar`) as `text/calendar`, the media type the route sends, instead of `application/json`.
