export function moveStart(shownTop: number, inFlight: number, top: number): number {
  return shownTop + inFlight - top;
}
