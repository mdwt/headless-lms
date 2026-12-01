import type { ObjectStorage } from '../shared/ports.js';

export interface SignedFile {
  key: string;
  saveAs?: string;
}

export interface SignedFileUrls {
  signed(file: SignedFile): Promise<string>;
}

export function createSignedFileUrls(
  storage: Pick<ObjectStorage, 'presignDownload'>,
  expiresInSeconds: number,
): SignedFileUrls {
  return {
    signed: ({ key, saveAs }) =>
      storage.presignDownload({
        key,
        expiresInSeconds,
        ...(saveAs === undefined ? {} : { downloadFilename: saveAs }),
      }),
  };
}
