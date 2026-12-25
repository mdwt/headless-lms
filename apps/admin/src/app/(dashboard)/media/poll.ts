import { readDelay } from "./upload-flow";

export function startPoll(ask: (isCurrent: () => boolean) => Promise<void>): () => void {
  let isCurrent = true;
  let timer: ReturnType<typeof setTimeout>;

  function schedule(asked: number) {
    timer = setTimeout(async () => {
      await ask(() => isCurrent);
      if (isCurrent) schedule(asked + 1);
    }, readDelay(asked));
  }

  schedule(0);
  return () => {
    isCurrent = false;
    clearTimeout(timer);
  };
}
