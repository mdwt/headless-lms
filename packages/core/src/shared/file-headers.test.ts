import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const BANNER = /^\/\/ [a-z]+(?:-[a-z]+)* context — /;

function typescriptFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return typescriptFiles(path);
    }
    return path.endsWith('.ts') ? [path] : [];
  });
}

describe('context file headers', () => {
  it('do not open by restating the context and the filename', () => {
    const offenders = typescriptFiles(root).flatMap((path) => {
      const first = readFileSync(path, 'utf8')
        .split('\n')
        .find((line) => line.trim() !== '');
      return first && BANNER.test(first) ? [path.slice(root.length)] : [];
    });
    expect(offenders).toEqual([]);
  });

  it('also rejects a kebab-case context name', () => {
    expect(BANNER.test('// content-plate context — public surface.')).toBe(true);
    expect(BANNER.test('// discussion context — ports.')).toBe(true);
    expect(BANNER.test('// Re-export only what other contexts may use.')).toBe(false);
  });
});
