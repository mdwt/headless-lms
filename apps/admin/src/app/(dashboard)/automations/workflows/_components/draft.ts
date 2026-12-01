import type {
  Automation,
  AutomationAction,
  AutomationTriggerInfo,
  AvailableAction,
} from "@/lib/api/types";

/** The editor's working copy of an automation's config object. */
export interface AutomationDraft {
  name: string;
  description: string;
  triggers: string[];
  actions: AutomationAction[];
  enabled: boolean;
}

export type EditorSelection = { kind: "trigger" } | { kind: "action"; index: number } | null;

/** "slack.postToChannel" → "Post to channel", "sendEmail" → "Send email". */
export function actionLabel(type: string): string {
  const id = type.includes(".") ? type.slice(type.indexOf(".") + 1) : type;
  const words = id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function draftFromAutomation(automation: Automation | null): AutomationDraft {
  if (!automation) return { name: "", description: "", triggers: [], actions: [], enabled: true };
  return {
    name: automation.name,
    description: automation.description ?? "",
    triggers: [...automation.triggers],
    actions: automation.actions.map((a) => ({ type: a.type, input: { ...a.input } })),
    enabled: automation.enabled,
  };
}

export function requiredInputKeys(def: AvailableAction | undefined): string[] {
  const required = (def?.inputSchema as { required?: unknown } | undefined)?.required;
  return Array.isArray(required) ? required.filter((k): k is string => typeof k === "string") : [];
}

const isBlank = (v: unknown) => v == null || v === "";

type InputProperties = Record<string, { enum?: unknown[] } & Record<string, unknown>>;

function inputProperties(def: AvailableAction): InputProperties {
  return (def.inputSchema as { properties?: InputProperties }).properties ?? {};
}

export function templatesForTriggers(
  chosen: readonly string[],
  triggers: readonly AutomationTriggerInfo[],
): string[] {
  const lists = chosen.map((type) => triggers.find((t) => t.type === type)?.emailTemplates ?? []);
  const [first = [], ...rest] = lists;
  return first.filter((template) => rest.every((list) => list.includes(template)));
}

export function fitActionToTriggers(
  def: AvailableAction,
  chosen: readonly string[],
  triggers: readonly AutomationTriggerInfo[],
): AvailableAction {
  const properties = inputProperties(def);
  const template = properties.template;
  if (def.type !== "sendEmail" || chosen.length === 0 || !template?.enum) return def;
  const fits = templatesForTriggers(chosen, triggers);
  return {
    ...def,
    inputSchema: {
      ...def.inputSchema,
      properties: {
        ...properties,
        template: { ...template, enum: template.enum.filter((v) => fits.includes(String(v))) },
      },
    } as AvailableAction["inputSchema"],
  };
}

export function unfitInputKeys(action: AutomationAction, def: AvailableAction): string[] {
  return Object.entries(inputProperties(def))
    .filter(([key, prop]) => {
      const value = action.input[key];
      return prop.enum !== undefined && !isBlank(value) && !prop.enum.includes(value);
    })
    .map(([key]) => key);
}

/** A step is complete when its type is chosen, every schema-required input is set and every listed value is one of its options. */
export function isActionComplete(
  action: AutomationAction,
  def: AvailableAction | undefined,
): boolean {
  if (!action.type || !def) return false;
  return (
    requiredInputKeys(def).every((key) => !isBlank(action.input[key])) &&
    unfitInputKeys(action, def).length === 0
  );
}

/** First problem blocking a save, or null when the draft is saveable. */
export function validateDraft(
  draft: AutomationDraft,
  defs: Map<string, AvailableAction>,
): string | null {
  if (!draft.name.trim()) return "Give the workflow a name before saving.";
  if (draft.triggers.length === 0) return "Choose a trigger — the event this workflow reacts to.";
  for (const [i, action] of draft.actions.entries()) {
    if (!action.type) return `Step ${i + 1} needs an action.`;
    const def = defs.get(action.type);
    const unfit = def ? unfitInputKeys(action, def) : [];
    if (unfit.length > 0) {
      return `Step ${i + 1} (${actionLabel(action.type)}) has a ${unfit[0]} that can't be used with the chosen triggers.`;
    }
    if (!isActionComplete(action, defs.get(action.type))) {
      return `Step ${i + 1} (${actionLabel(action.type)}) is missing required configuration.`;
    }
  }
  return null;
}

export function draftToPayload(draft: AutomationDraft): {
  name: string;
  description?: string;
  triggers: string[];
  actions: AutomationAction[];
} {
  const description = draft.description.trim();
  return {
    name: draft.name.trim(),
    description: description || undefined,
    triggers: draft.triggers,
    actions: draft.actions.map((a) => ({ type: a.type, input: a.input })),
  };
}
