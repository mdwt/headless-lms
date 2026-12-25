import { isRefusal, type Refusal } from "@/lib/api/refusal";

export async function filesAfterConflict<File extends { assetId: string }>(
  refusal: Refusal,
  assetId: string,
  readFiles: () => Promise<File[] | Refusal>,
): Promise<File[] | Refusal> {
  if (refusal.code !== "conflict") return refusal;
  const files = await readFiles();
  if (isRefusal(files)) return files;
  return files.some((file) => file.assetId === assetId) ? files : refusal;
}
