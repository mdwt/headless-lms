import { useLayoutEffect, useState } from "react";
import {
  DEFAULT_STATE,
  hasEstimate,
  readState,
  writeState,
  type CalculatorState,
} from "../../lib/video-pricing/src/state";

const WRITE_DELAY_MS = 250;

interface Snapshot {
  state: CalculatorState;
  addressRead: boolean;
  openedFromLink: boolean;
}

const BEFORE_ADDRESS: Snapshot = {
  state: DEFAULT_STATE,
  addressRead: false,
  openedFromLink: false,
};

function createStore() {
  const listeners = new Set<(snapshot: Snapshot) => void>();
  let state = DEFAULT_STATE;
  let openedFromLink: boolean | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (next: CalculatorState) => {
    state = next;
    listeners.forEach((listener) =>
      listener({ state, addressRead: true, openedFromLink: openedFromLink ?? false }),
    );
  };

  const load = () => {
    openedFromLink ??= hasEstimate(window.location.search);
    show(window.location.search ? readState(window.location.search) : DEFAULT_STATE);
  };

  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const { pathname, search, hash } = window.location;
    window.history.replaceState(null, "", `${pathname}?${writeState(state, search)}${hash}`);
  };

  return {
    set: (next: CalculatorState) => {
      show(next);
      clearTimeout(timer);
      timer = setTimeout(save, WRITE_DELAY_MS);
    },
    link: () => {
      save();
      return window.location.href;
    },
    subscribe: (listener: (snapshot: Snapshot) => void) => {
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
  const [snapshot, setSnapshot] = useState(BEFORE_ADDRESS);
  useLayoutEffect(() => store.subscribe(setSnapshot), [store]);
  return { ...snapshot, setState: store.set, link: store.link };
}
