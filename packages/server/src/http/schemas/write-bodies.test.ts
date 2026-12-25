import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('write request bodies', () => {
  it('reject a field they do not declare', async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const routeDir = fileURLToPath(new URL('../routes', import.meta.url));
    const schemaDir = fileURLToPath(new URL('.', import.meta.url));
    const bodies = new Set<string>();
    for (const file of readdirSync(routeDir, { encoding: 'utf8', recursive: true })) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) {
        continue;
      }
      const text = readFileSync(`${routeDir}/${file}`, 'utf8');
      for (const match of text.matchAll(/body:\s*([A-Z][A-Za-z0-9]*)/g)) {
        bodies.add(match[1]!);
      }
    }
    const loose: string[] = [];
    for (const file of readdirSync(schemaDir)) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) {
        continue;
      }
      const loaded = (await import(/* @vite-ignore */ `./${file.slice(0, -3)}.js`)) as Record<
        string,
        unknown
      >;
      for (const [name, value] of Object.entries(loaded)) {
        if (!bodies.has(name) || !isSchema(value)) {
          continue;
        }
        if (!rejectsUnknown(value)) {
          loose.push(`${file} ${name}`);
        }
      }
    }
    expect(loose, `schemas under ${root}`).toEqual([]);
    expect(bodies.size).toBeGreaterThan(0);
    expect(bodies.has('UpdateProfile')).toBe(true);
  });
});

function rejectsUnknown(schema: Schema): boolean {
  if (hasUnknownKey(schema.safeParse({ notADeclaredField: 'x' }))) {
    return true;
  }
  for (const state of ['following', 'muted', 'none']) {
    const parsed = schema.safeParse({ state, notADeclaredField: 'x' });
    if (parsed.success) {
      return false;
    }
    if (hasUnknownKey(parsed)) {
      return true;
    }
  }
  return false;
}

function hasUnknownKey(parsed: ReturnType<Schema['safeParse']>): boolean {
  return (
    !parsed.success &&
    (parsed.error?.issues ?? []).some((issue) => issue.code === 'unrecognized_keys')
  );
}

type Schema = {
  safeParse(data: unknown): {
    success: boolean;
    error?: { issues: { code: string }[] };
  };
};

function isSchema(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && 'safeParse' in value;
}
