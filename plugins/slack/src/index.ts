// slack integration — satisfies the Integration contract; declares the config
// shape a Slack connection carries and the actions callers can invoke. The
// credential (bot token) is opaque to the platform; actions receive it
// revealed, at point of use, via the ActionContext.
//
// Assembly only — schemas live in schemas.ts, transport in client.ts, actions
// under actions/, and event formatting under notifications/.
import type { Integration, Validation } from "@headless-lms/core/types";
import { zodConfig, zodSecrets } from "@headless-lms/core/integrations";
import { SlackConfig, SlackSecrets } from "./schemas.js";
import { authTest } from "./client.js";
import { postToChannel } from "./actions/post-to-channel.js";
import { listChannels } from "./actions/list-channels.js";

const slack: Integration = {
  id: "slack",
  ...zodConfig(SlackConfig),
  ...zodSecrets(SlackSecrets),
  verifySecrets: async (secrets): Promise<Validation> => {
    const parsed = SlackSecrets.safeParse(secrets);
    if (!parsed.success) {
      return { ok: false, errors: ["a bot token is required"] };
    }
    try {
      await authTest({ botToken: parsed.data.botToken });
      return { ok: true };
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
  },
  actions: [postToChannel, listChannels],
};

export default slack;
