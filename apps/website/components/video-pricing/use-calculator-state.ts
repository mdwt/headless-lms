import { useState, useSyncExternalStore } from "react";
import {
  DEFAULT_STATE,
  readState,
  writeState,
  type CalculatorState,
} from "@/lib/video-pricing/src/state";

const WRITE_DELAY_MS = 250;

function createStore() {
  const listeners = new Set<() => void>();
  let state = DEFAULT_STATE;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (next: CalculatorState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  const load = () => {
    show(window.location.search ? readState(window.location.search) : DEFAULT_STATE);
  };

  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const { pathname, search, hash } = window.location;
    window.history.replaceState(null, "", `${pathname}?${writeState(state, search)}${hash}`);
  };

  return {
    get: () => state,
    set: (next: CalculatorState) => {
      show(next);
      clearTimeout(timer);
      timer = setTimeout(save, WRITE_DELAY_MS);
    },
    link: () => {
      save();
      return window.location.href;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      load();
      window.addEventListener("popstate", load);
      return () => {
        listeners.delete(listener);
        clearTimeout(timer);
        window.removeEventListener("popstate", load);
      };
    },
  };
}

export function useCalculatorState() {
  const [store] = useState(createStore);
  const state = useSyncExternalStore(store.subscribe, store.get, () => DEFAULT_STATE);
  return { state, setState: store.set, link: store.link };
}
