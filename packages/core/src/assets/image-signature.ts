export const IMAGE_SIGNATURE_BYTES = 64;

const AVIF_BRANDS = new Set(['avif', 'avis']);

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  return (
    bytes.length >= at + prefix.length && prefix.every((byte, index) => bytes[at + index] === byte)
  );
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

function isAvif(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || !startsWith(bytes, ascii('ftyp'), 4)) {
    return false;
  }
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const end = Math.min(boxSize, bytes.length);
  const brandAt = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (AVIF_BRANDS.has(brandAt(8))) {
    return true;
  }
  for (let at = 16; at + 4 <= end; at += 4) {
    if (AVIF_BRANDS.has(brandAt(at))) {
      return true;
    }
  }
  return false;
}

const SIGNATURES: Record<string, (bytes: Uint8Array) => boolean> = {
  'image/png': (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]),
  'image/gif': (bytes) => startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a')),
  'image/webp': (bytes) => startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8),
  'image/avif': isAvif,
};

export function matchesImageType(contentType: string, bytes: Uint8Array): boolean {
  const matches = SIGNATURES[contentType.trim().toLowerCase()];
  return matches !== undefined && matches(bytes);
}
