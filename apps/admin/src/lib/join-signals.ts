export function joinSignals(given: (AbortSignal | undefined)[]): {
  signal: AbortSignal;
  release: () => void;
} {
  const signals = given.filter((signal) => signal !== undefined);
  const joined = new AbortController();
  const release = () => signals.forEach((signal) => signal.removeEventListener("abort", stop));
  function stop() {
    release();
    joined.abort(signals.find((signal) => signal.aborted)?.reason);
  }
  if (signals.some((signal) => signal.aborted)) stop();
  else signals.forEach((signal) => signal.addEventListener("abort", stop));
  return { signal: joined.signal, release };
}
