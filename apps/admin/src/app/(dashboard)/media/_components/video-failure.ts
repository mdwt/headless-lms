export type Failure = "failed" | "unsupported";

export const FAILURE_TEXT: Record<Failure, string> = {
  failed: "This video could not be loaded. Reload the page to try again.",
  unsupported:
    "This browser cannot play this video. Open the page in a current version of Chrome, Edge, Firefox or Safari.",
};

interface PlayerState {
  state: { source: { src: unknown } };
  provider: { type: string } | null;
}

export function failureEvents(fail: (kind: Failure) => void) {
  return {
    onHlsUnsupported: () => fail("unsupported"),
    onError: (player: PlayerState | null) =>
      fail(player?.state.source.src === "" ? "unsupported" : "failed"),
    onErrorCapture: (player: PlayerState | null, target: EventTarget) => {
      if (target instanceof HTMLSourceElement && player?.provider?.type === "video") {
        fail("failed");
      }
    },
  };
}
