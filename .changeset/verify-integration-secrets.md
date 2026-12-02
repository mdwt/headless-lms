---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/plugin-slack": minor
---

An integration can check the secrets it is connected with: `Integration.verifySecrets(secrets)` returns a `Validation`. `connectIntegration` (`POST /api/integrations`) and `reconnectIntegration` (`POST /api/integrations/{integrationId}/reconnect`) answer 400 with the reason when it refuses them, and store nothing. The Slack integration checks the bot token with Slack's `auth.test`.
