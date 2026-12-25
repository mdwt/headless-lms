export type HlsLibrary = typeof import("hls.js").default;

export async function loadHlsLibrary(): Promise<HlsLibrary> {
  const { default: library } = await import("hls.js");
  return library;
}
