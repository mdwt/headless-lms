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

interface Offer {
  title: string;
  description: string;
  label: string;
  busy: string;
  step(): Promise<void>;
}

const CLOSING =
  "If you close this, the file stays in the library but is not added here, and adding it later means uploading it again.";

const ACTION_BELOW = {
  toast: "flex-wrap",
  content: "min-w-0 flex-[1_1_calc(100%-2rem)]",
  actionButton: "ml-6!",
};

const ACTION_BUSY = {
  ...ACTION_BELOW,
  actionButton: "ml-6! cursor-default! opacity-60",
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

  function offer({ title, description, label, busy, step }: Offer) {
    say("info", title, {
      description: `${description} ${CLOSING}`,
      duration: Infinity,
      closeButton: true,
      classNames: ACTION_BELOW,
      action: {
        label,
        onClick: (event) => {
          event.preventDefault();
          say("loading", busy, {
            classNames: ACTION_BUSY,
            action: { label, onClick: (again) => again.preventDefault() },
          });
          void run(step);
        },
      },
    });
  }

  function offerCheck(assetId: string, description = "The file was sent. Check again to finish.") {
    offer({
      title: "File not confirmed yet",
      description,
      label: "Check again",
      busy: "Checking the file",
      step: () => check(assetId),
    });
  }

  async function check(assetId: string) {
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
    return finish(answer);
  }

  async function finish(asset: Asset) {
    const attached = await answerOf(async () => (await attach(asset)) ?? asset);
    if (!attached) {
      offer({
        title: failed,
        description: UNREACHABLE,
        label: "Try again",
        busy: "Trying again",
        step: () => finish(asset),
      });
    } else if (isRefusal(attached)) {
      say("error", failed, { description: attached.refused });
    } else {
      say("success", done);
    }
  }

  function letRedirectThrough(err: unknown) {
    try {
      unstable_rethrow(err);
    } catch (redirect) {
      if (shownId !== undefined) toast.dismiss(shownId);
      throw redirect;
    }
  }

  async function run(step: () => Promise<void>) {
    try {
      await step();
    } catch (err) {
      letRedirectThrough(err);
      say("error", failed, { description: UNREACHABLE });
    }
  }

  await run(async () => settle(await calls.send(file, { contentId })));
}
