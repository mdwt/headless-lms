import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS } from '@headless-lms/core/organizations';
import { mcpCatalogue } from './catalogue.js';
import { TOOLS } from './tools/index.js';

const published = fileURLToPath(
  new URL('../../../../../apps/website/lib/mcp-catalogue.json', import.meta.url),
);

describe('mcp catalogue', () => {
  it('lists every tool and every permission', () => {
    const catalogue = mcpCatalogue();
    expect(catalogue.tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    expect(catalogue.permissions.map((entry) => entry.permission)).toEqual([...ALL_PERMISSIONS]);
  });

  it('describes each input field with its type and whether it is required', () => {
    const grant = mcpCatalogue().tools.find((tool) => tool.name === 'grant_entitlement');
    expect(grant?.fields.find((field) => field.name === 'expiresAt')).toMatchObject({
      required: true,
      type: 'date-time | null',
    });
  });

  it('describes the role and invite fields whose meaning is not in their name', () => {
    const tools = mcpCatalogue().tools;
    const described = (tool: string, field: string) =>
      tools.find((entry) => entry.name === tool)?.fields.find((entry) => entry.name === field)
        ?.description;
    for (const field of ['base', 'levels', 'team', 'permissions']) {
      expect(described('create_role', field), field).toEqual(expect.any(String));
    }
    for (const field of ['levels', 'team', 'permissions']) {
      expect(described('update_role', field), field).toEqual(expect.any(String));
    }
    expect(described('create_invite', 'roleKey')).toEqual(expect.any(String));
    expect(described('create_invite', 'sendEmail')).toEqual(expect.any(String));
    expect(described('set_org_role', 'roleKey')).toEqual(expect.any(String));
    expect(described('assign_role', 'roleKey')).toEqual(expect.any(String));
  });

  it('matches the catalogue the docs site publishes', () => {
    expect(JSON.parse(readFileSync(published, 'utf8'))).toEqual(mcpCatalogue());
  });
});
