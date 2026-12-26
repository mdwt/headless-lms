import type { EditorMediaKind } from "@headless-lms/editor";

import type { AssetKind } from "@/lib/api/types";

export interface PickFilters {
  kind?: AssetKind;
  downloadable?: true;
  delivery?: "file";
  takesProcessing?: true;
}

export function pickFilters(kind: EditorMediaKind): PickFilters {
  if (kind === "file") return { downloadable: true, delivery: "file" };
  return kind === "video" ? { kind, takesProcessing: true } : { kind };
}
