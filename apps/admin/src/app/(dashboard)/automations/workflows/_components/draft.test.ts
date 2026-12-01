import { describe, expect, it } from "vitest";

import type { AutomationTriggerInfo, AvailableAction } from "@/lib/api/types";

import { fitActionToTriggers, templatesForTriggers, validateDraft } from "./draft";

function trigger(type: string, emailTemplates: string[]): AutomationTriggerInfo {
  return { type, label: type, category: "Access", description: "", emailTemplates };
}

const TRIGGERS = [
  trigger("entitlement.created", ["accessGranted", "welcome"]),
  trigger("entitlement.deleted", ["accessRevoked", "welcome"]),
  trigger("identity.user.created", []),
];

const SEND_EMAIL: AvailableAction = {
  type: "sendEmail",
  description: "Send an email.",
  inputSchema: {
    type: "object",
    required: ["template"],
    properties: {
      template: { enum: ["accessGranted", "accessRevoked", "welcome", "courseCompleted"] },
    },
  },
  source: "system",
};

function templateOptions(def: AvailableAction): unknown {
  return (def.inputSchema as { properties: { template: { enum: unknown } } }).properties.template
    .enum;
}

describe("templatesForTriggers", () => {
  it("keeps the templates every chosen trigger can send", () => {
    expect(templatesForTriggers(["entitlement.created"], TRIGGERS)).toEqual([
      "accessGranted",
      "welcome",
    ]);
    expect(templatesForTriggers(["entitlement.created", "entitlement.deleted"], TRIGGERS)).toEqual([
      "welcome",
    ]);
  });

  it("is empty for a trigger the catalog does not list, such as a schedule", () => {
    expect(templatesForTriggers(["schedule:0 9 * * *"], TRIGGERS)).toEqual([]);
  });
});

describe("fitActionToTriggers", () => {
  it("offers only the templates the chosen triggers can send", () => {
    expect(
      templateOptions(fitActionToTriggers(SEND_EMAIL, ["entitlement.created"], TRIGGERS)),
    ).toEqual(["accessGranted", "welcome"]);
    expect(
      templateOptions(fitActionToTriggers(SEND_EMAIL, ["identity.user.created"], TRIGGERS)),
    ).toEqual([]);
  });

  it("leaves the options alone before a trigger is chosen and for other actions", () => {
    expect(fitActionToTriggers(SEND_EMAIL, [], TRIGGERS)).toBe(SEND_EMAIL);
    const grant = { ...SEND_EMAIL, type: "grantAccess" };
    expect(fitActionToTriggers(grant, ["entitlement.created"], TRIGGERS)).toBe(grant);
  });
});

describe("validateDraft", () => {
  it("refuses a template the chosen triggers cannot send", () => {
    const triggers = ["entitlement.created"];
    const defs = new Map([["sendEmail", fitActionToTriggers(SEND_EMAIL, triggers, TRIGGERS)]]);
    const draft = {
      name: "Welcome",
      description: "",
      triggers,
      enabled: true,
      actions: [{ type: "sendEmail", input: { template: "courseCompleted" } }],
    };
    expect(validateDraft(draft, defs)).toBe(
      "Step 1 (Send email) has a template that can't be used with the chosen triggers.",
    );
    expect(
      validateDraft(
        { ...draft, actions: [{ type: "sendEmail", input: { template: "welcome" } }] },
        defs,
      ),
    ).toBeNull();
  });
});
