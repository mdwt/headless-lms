import type { Asset } from "@/lib/api/types";

import { isRefusal, UNREACHABLE, type Refusal } from "../../../lib/api/refusal";

import { answerOf, ENDED_BY } from "./upload-flow";

export async function checkAgain(
  id: string,
  confirm: (id: string) => Promise<Asset | Refusal>,
): Promise<{ asset: Asset | null; note: string | null }> {
  const answer = await answerOf(() => confirm(id));
  if (!answer) return { asset: null, note: UNREACHABLE };
  if (isRefusal(answer)) {
    return { asset: null, note: ENDED_BY.get(answer.status ?? 0) ?? answer.refused };
  }
  return {
    asset: answer,
    note: answer.status === "pending" ? "Checked just now. The file has not arrived yet." : null,
  };
}
