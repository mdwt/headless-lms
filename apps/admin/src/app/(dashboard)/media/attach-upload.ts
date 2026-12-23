import { unstable_rethrow } from "next/navigation";
import { toast, type ExternalToast } from "sonner";

import { isRefusal, UNREACHABLE, type Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

import { answerOf, ENDED_BY, isNotReady, refuseMissing } from "./upload-flow";

export interface Attachment {
  contentId: string;
  toastId?: string;
  done: string;
  failed: string;
  attach(asset: Asset): Promise<Refusal | null>;
}

export interface AttachCalls {
  send(file: File, options: { contentId: string }): Promise<Asset | Refusal>;
  confirm(id: string): Promise<Asset | Refusal>;
  remove(id: string): Promise<Refusal | null>;
}

const SENT = "The file was sent, so there is no need to upload it again. Check again to finish.";

const ACTION_BELOW = {
  toast: "flex-wrap",
  content: "min-w-0 flex-[1_1_calc(100%-2rem)]",
  actionButton: "ml-6!",
};

export async function attachUpload(
  file: File,
  { contentId, toastId, done, failed, attach }: Attachment,
  calls: AttachCalls,
): Promise<void> {
  let shownId: string | number | undefined = toastId;

  function say(
    kind: "success" | "error" | "info" | "loading",
    title: string,
    { description, action, duration, closeButton, classNames }: ExternalToast = {},
  ) {
    shownId = toast[kind](title, {
      id: shownId,
      description,
      action,
      duration,
      closeButton,
      classNames,
    });
  }

  function offerCheck(assetId: string, description = SENT) {
    say("info", "File not confirmed yet", {
      description,
      duration: Infinity,
      closeButton: true,
      classNames: ACTION_BELOW,
      action: {
        label: "Check again",
        onClick: (event) => {
          event.preventDefault();
          void run(() => check(assetId));
        },
      },
    });
  }

  async function check(assetId: string) {
    say("loading", "Checking the file");
    const answer = await answerOf(() => calls.confirm(assetId));
    if (!answer) return offerCheck(assetId, UNREACHABLE);
    if (isRefusal(answer)) {
      return settle({ refused: ENDED_BY.get(answer.status ?? 0) ?? answer.refused });
    }
    return settle(await refuseMissing(answer, calls.remove));
  }

  async function settle(answer: Asset | Refusal) {
    if (isRefusal(answer)) {
      if (isNotReady(answer)) offerCheck(answer.assetId);
      else say("error", failed, { description: answer.refused });
      return;
    }
    if (answer.status === "failed") {
      say("error", failed, { description: answer.failureReason ?? undefined });
      return;
    }
    if (answer.status !== "ready") return offerCheck(answer.id);
    const refusal = await attach(answer);
    if (refusal) say("error", failed, { description: refusal.refused });
    else say("success", done);
  }

  async function run(step: () => Promise<void>) {
    try {
      await step();
    } catch (err) {
      unstable_rethrow(err);
      say("error", failed, { description: UNREACHABLE });
    }
  }

  await run(async () => settle(await calls.send(file, { contentId })));
}
