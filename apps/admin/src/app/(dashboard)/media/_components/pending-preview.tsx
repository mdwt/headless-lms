"use client";

import { useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { CloudUpload, Loader2, RefreshCw } from "lucide-react";

import type { Asset } from "@/lib/api/types";
import { UNREACHABLE } from "@/lib/api/refusal";
import { Button } from "@/components/ui/button";

import { confirmAssetAction } from "../actions";
import { checkAgain } from "../check-again";
import { NOT_READY_TEXT } from "../upload-flow";

export function PendingPreview({
  assetId,
  wasSent,
  onChecked,
}: {
  assetId: string;
  wasSent: boolean;
  onChecked: (asset: Asset) => void;
}) {
  const [isChecking, setIsChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function onCheck() {
    if (isChecking) return;
    setIsChecking(true);
    setNote(null);
    try {
      const checked = await checkAgain(assetId, confirmAssetAction);
      setNote(checked.note);
      if (checked.asset) onChecked(checked.asset);
    } catch (err) {
      unstable_rethrow(err);
      setNote(UNREACHABLE);
    } finally {
      setIsChecking(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-2 px-4 py-6 text-center text-ink-3">
      <CloudUpload className="size-8" />
      <p className="text-sm text-pretty">
        {wasSent ? NOT_READY_TEXT.upload_unconfirmed : "This file has not arrived yet."}
      </p>
      <Button
        variant="secondary"
        size="sm"
        onClick={onCheck}
        aria-disabled={isChecking}
        className="aria-disabled:cursor-default aria-disabled:opacity-60"
      >
        {isChecking ? <Loader2 className="animate-spin" /> : <RefreshCw />}
        Check again
      </Button>
      <p role="status" className="min-h-5 text-sm text-pretty">
        {isChecking ? "Checking…" : note}
      </p>
    </div>
  );
}
