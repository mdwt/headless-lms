import type { EditorMediaKind } from "@headless-lms/editor";

import type { AssetKind } from "@/lib/api/types";

export interface PickFilters {
  kind?: AssetKind;
  downloadable?: true;
  delivery?: "file";
}

export function pickFilters(kind: EditorMediaKind): PickFilters {
  return kind === "file" ? { downloadable: true, delivery: "file" } : { kind };
}
