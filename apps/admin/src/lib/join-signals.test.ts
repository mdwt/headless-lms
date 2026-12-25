import { describe, expect, it, vi } from "vitest";

import { joinSignals } from "./join-signals";

type Listen = (type: string, listener: EventListenerOrEventListenerObject) => void;

function source() {
  const controller = new AbortController();
  const { signal } = controller;
  const listeners = new Set<unknown>();
  const add: Listen = signal.addEventListener.bind(signal);
  const remove: Listen = signal.removeEventListener.bind(signal);
  const listen: Listen = (type, listener) => {
    listeners.add(listener);
    add(type, listener);
  };
  const leave: Listen = (type, listener) => {
    listeners.delete(listener);
    remove(type, listener);
  };
  Object.assign(signal, { addEventListener: listen, removeEventListener: leave });
  return { controller, signal, listeners };
}

describe("a signal joined from two", () => {
  it.each([
    [0, 1],
    [1, 0],
  ])("aborts at once with the reason of the one that aborts first (%i)", (first, second) => {
    const sources = [source(), source()];
    const { signal } = joinSignals(sources.map((given) => given.signal));
    const heard = vi.fn(() => signal.reason);
    signal.addEventListener("abort", heard);
    expect(signal.aborted).toBe(false);

    sources[first]!.controller.abort("first");
    expect(signal.aborted).toBe(true);
    sources[second]!.controller.abort("second");
    expect(signal.reason).toBe("first");
    expect(heard.mock.results).toEqual([{ type: "return", value: "first" }]);
  });

  it.each([0, 1])("is aborted from the start when one already is (%i)", (index) => {
    const sources = [source(), source()];
    sources[index]!.controller.abort("before");
    const { signal } = joinSignals(sources.map((given) => given.signal));
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe("before");
    expect(sources.map(({ listeners }) => listeners.size)).toEqual([0, 0]);
  });

  it("leaves no listener on the other one when one aborts", () => {
    const [block, session] = [source(), source()];
    joinSignals([block.signal, session.signal]);
    expect(session.listeners.size).toBe(1);
    block.controller.abort();
    expect(session.listeners.size).toBe(0);
  });

  it("leaves no listener on either once it is released, and aborts no more", () => {
    const sources = [source(), source()];
    const { signal, release } = joinSignals(sources.map((given) => given.signal));
    release();
    expect(sources.map(({ listeners }) => listeners.size)).toEqual([0, 0]);
    sources[0]!.controller.abort();
    expect(signal.aborted).toBe(false);
  });

  it("goes without the ones that are not given", () => {
    const { controller, signal: given } = source();
    const { signal } = joinSignals([undefined, given]);
    controller.abort("stopped");
    expect(signal.reason).toBe("stopped");
    expect(joinSignals([undefined]).signal.aborted).toBe(false);
  });
});
