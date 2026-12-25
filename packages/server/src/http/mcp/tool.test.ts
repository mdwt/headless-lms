import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ActionInvocationError } from '@headless-lms/core/integrations';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { classifyError } from '../errors.js';
import { fakeContainer, toolContext } from './test-support.js';
import { defineTool, runTool } from './tool.js';

function tool(call: (input: { id: string }) => unknown) {
  return defineTool({
    name: 'probe',
    title: 'Probe',
    description: 'Probe',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: z.object({ id: z.string() }),
    call: (input) => call(input),
  });
}

const ctx = () => toolContext(fakeContainer());

describe('runTool', () => {
  it('passes the parsed input to the call and returns its result', async () => {
    const seen: unknown[] = [];
    const result = await runTool(
      tool((input) => (seen.push(input), { a: 1 })),
      { id: 'x' },
      ctx(),
    );
    expect(seen).toEqual([{ id: 'x' }]);
    expect(result).toEqual({
      content: [{ type: 'text', text: '{"a":1}' }],
      structuredContent: { a: 1 },
    });
  });

  it('wraps a list result', async () => {
    const result = await runTool(
      tool(() => [1, 2]),
      { id: 'x' },
      ctx(),
    );
    expect(result.structuredContent).toEqual({ result: [1, 2] });
  });

  it('answers ok when the call returns nothing', async () => {
    const result = await runTool(
      tool(() => undefined),
      { id: 'x' },
      ctx(),
    );
    expect(result.structuredContent).toEqual({ ok: true });
  });

  it('shapes the result with the output schema when the tool has one', async () => {
    const shaped = defineTool({
      name: 'probe',
      title: 'Probe',
      description: 'Probe',
      kind: 'read',
      idempotent: true,
      openWorld: false,
      input: z.object({ id: z.string() }),
      output: z.object({ id: z.string() }),
      call: () => ({ id: 'x', tokenHash: 'secret' }),
    });
    const result = await runTool(shaped, { id: 'x' }, ctx());
    expect(result.structuredContent).toEqual({ id: 'x' });
  });

  it('reports only an invalid tool input as invalid input', async () => {
    const own = await runTool(
      tool(() => ({ a: 1 })),
      { id: 7 },
      ctx(),
    );
    expect(own.isError).toBe(true);
    expect(own.content[0]?.text).toMatch(/^Invalid input/);
    const inner = await runTool(
      tool(() => z.object({ secretRef: z.string() }).parse({})),
      { id: 'x' },
      ctx(),
    );
    expect(inner.isError).toBe(true);
    expect(inner.content[0]?.text).toBe('Internal error (request req_test)');
  });

  it('answers not found when the call returns null or false', async () => {
    for (const value of [null, false]) {
      const result = await runTool(
        tool(() => value),
        { id: 'x' },
        ctx(),
      );
      expect(result).toEqual({ content: [{ type: 'text', text: 'Not found.' }], isError: true });
    }
  });

  it('reports invalid input without calling', async () => {
    const call = vi.fn();
    const result = await runTool(tool(call), {}, ctx());
    expect(call).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/^Invalid input: /);
  });

  it('classifies service errors the way REST does', async () => {
    const error = new NotFoundError('Course', 'crs_1');
    const result = await runTool(
      tool(() => Promise.reject(error)),
      { id: 'x' },
      ctx(),
    );
    expect(result).toEqual({
      content: [{ type: 'text', text: classifyError(error)?.message }],
      isError: true,
    });
  });

  it('reports classified server-side errors with their message and does not log', async () => {
    const container = fakeContainer();
    const logged = vi.spyOn(container.logger, 'error');
    const error = new ActionInvocationError('int_1', 'act_1', new Error('boom'));
    expect(classifyError(error)?.status).toBe(502);
    const result = await runTool(
      tool(() => Promise.reject(error)),
      { id: 'x' },
      toolContext(container),
    );
    expect(result).toEqual({
      content: [{ type: 'text', text: classifyError(error)?.message }],
      isError: true,
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it('hides internal errors behind the request id and logs them', async () => {
    const container = fakeContainer();
    const logged = vi.spyOn(container.logger, 'error');
    const result = await runTool(
      tool(() => Promise.reject(new Error('db down'))),
      { id: 'x' },
      toolContext(container),
    );
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Internal error (request req_test)' }],
      isError: true,
    });
    expect(logged).toHaveBeenCalledWith(
      'mcp tool failed',
      expect.objectContaining({ tool: 'probe' }),
    );
  });

  it('logs each call with the tool, the caller and how long it took', async () => {
    const container = fakeContainer();
    const logged = vi.spyOn(container.logger, 'info');
    await runTool(
      tool(() => ({ a: 1 })),
      { id: 'x' },
      toolContext(container),
    );
    expect(logged).toHaveBeenCalledWith(
      'mcp tool called',
      expect.objectContaining({
        tool: 'probe',
        orgId: 'org_1',
        actorId: expect.any(String),
        durationMs: expect.any(Number),
      }),
    );
  });

  it('logs refused input with the fields that failed', async () => {
    const container = fakeContainer();
    const logged = vi.spyOn(container.logger, 'info');
    await runTool(
      tool(() => ({ a: 1 })),
      { id: 7 },
      toolContext(container),
    );
    expect(logged).toHaveBeenCalledWith(
      'mcp tool input refused',
      expect.objectContaining({
        tool: 'probe',
        orgId: 'org_1',
        issues: [expect.objectContaining({ path: 'id', code: 'invalid_type' })],
      }),
    );
  });

  it('logs a result that was not found', async () => {
    const container = fakeContainer();
    const logged = vi.spyOn(container.logger, 'info');
    await runTool(
      tool(() => null),
      { id: 'x' },
      toolContext(container),
    );
    expect(logged).toHaveBeenCalledWith(
      'mcp tool refused',
      expect.objectContaining({ tool: 'probe', status: 404 }),
    );
  });

  it('logs the ids a refused call named, and no other argument', async () => {
    const container = fakeContainer();
    const logged = vi.spyOn(container.logger, 'info');
    const named = defineTool({
      name: 'probe',
      title: 'Probe',
      description: 'Probe',
      kind: 'write',
      idempotent: false,
      openWorld: false,
      input: z.object({ courseId: z.string(), key: z.string(), body: z.string() }),
      call: () => Promise.reject(new NotFoundError('Course', 'crs_1')),
    });
    await runTool(
      named,
      { courseId: 'crs_1', key: 'admin', body: 'private text' },
      toolContext(container),
    );
    expect(logged).toHaveBeenCalledWith(
      'mcp tool refused',
      expect.objectContaining({
        tool: 'probe',
        status: 404,
        ids: { courseId: 'crs_1', key: 'admin' },
      }),
    );
  });
});
