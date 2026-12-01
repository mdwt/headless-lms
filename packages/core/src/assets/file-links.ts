import type { ObjectStorage } from '../shared/ports.js';

export interface FileLinks {
  signed(key: string): Promise<string>;
}

export function createFileLinks(
  storage: Pick<ObjectStorage, 'presignDownload'>,
  expiresInSeconds: number,
): FileLinks {
  return {
    signed: (key) => storage.presignDownload({ key, expiresInSeconds }),
  };
}
