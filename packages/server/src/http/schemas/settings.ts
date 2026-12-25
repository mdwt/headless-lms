import { z } from 'zod';

/** A namespace's values. The owning domain defines the shape; the contract
 *  carries it opaquely so a new namespace needs no contract change. */
export const SettingsValue = z.record(z.string(), z.unknown());
export type SettingsValue = z.infer<typeof SettingsValue>;

export const ScopeSettings = z.object({
  scopeId: z.string(),
  namespaces: z.record(z.string(), z.any()),
});
export type ScopeSettings = z.infer<typeof ScopeSettings>;

export const SettingsScopeParam = z.object({
  scopeId: z
    .string()
    .describe('The id of the scope the settings belong to, such as an organization.'),
});
export const SettingsNamespaceParam = z.object({
  scopeId: z
    .string()
    .describe('The id of the scope the settings belong to, such as an organization.'),
  namespace: z
    .string()
    .describe('The settings namespace, one group of related values owned by a domain.'),
});

/** Partial by definition — the server shallow-merges it into the stored value. */
export const PatchSettings = SettingsValue;
