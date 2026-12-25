import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

import { isRefusal, UNREACHABLE, type Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

import { answerOf, ENDED_BY, isNotReady, refuseMissing } from "./upload-flow";

export interface Attachment {
  contentId: string;
  field?: string;
  aim: string;
  done: string;
  failed: string;
  attach(asset: Asset): Promise<Refusal | null>;
}

export interface Offer {
  id: string;
  field?: string;
  name: string;
  text: string;
  closing: string;
  label: string;
  isBusy: boolean;
  press(): void;
}

export interface AttachCalls {
  send(file: File, options: { contentId: string }): Promise<Asset | Refusal>;
  confirm(id: string): Promise<Asset | Refusal>;
  remove(id: string): Promise<Refusal | null>;
  offer(offer: Offer): void;
  withdraw(offer: Pick<Offer, "id" | "field">): void;
}

interface Place {
  last: number;
  attaching: Map<number, Promise<void>>;
}

const places = new Map<string, Place>();

function placeOf(field: string | undefined): Place {
  const held = field ? places.get(field) : undefined;
  const place = held ?? { last: -1, attaching: new Map() };
  if (field) places.set(field, place);
  return place;
}

let nextOrder = 0;

export async function attachUpload(
  file: File,
  { contentId, field, aim, done, failed, attach }: Attachment,
  calls: AttachCalls,
): Promise<void> {
  const order = nextOrder++;
  const id = `attach-${order}`;
  const place = placeOf(field);
  const isReplaced = () => place.last > order;

  function show(waiting: Offer) {
    if (isReplaced()) return;
    place.last = order;
    calls.offer(waiting);
  }

  function offer(
    given: Pick<Offer, "text" | "closing" | "label">,
    busy: string,
    step: () => Promise<void>,
  ) {
    const waiting: Offer = {
      ...given,
      id,
      field,
      name: file.name,
      isBusy: false,
      press() {
        show({ ...waiting, text: busy, isBusy: true });
        void run(step, () => show(waiting));
      },
    };
    show(waiting);
  }

  function offerCheck(assetId: string, text = `The file was sent but is not ${aim} yet.`) {
    offer(
      {
        text,
        closing: `stays in the library but is not ${aim}. Finishing it later means uploading it again.`,
        label: "Check again",
      },
      "Checking the file",
      () => check(assetId),
    );
  }

  function offerAttach(asset: Asset) {
    offer(
      {
        text: `${UNREACHABLE} The file may not be ${aim} yet.`,
        closing: `stays in the library but may not be ${aim}. Finishing it later means uploading it again.`,
        label: "Try again",
      },
      "Trying again",
      () => finish(asset),
    );
  }

  async function check(assetId: string) {
    const answer = await answerOf(() => calls.confirm(assetId));
    if (!answer) return offerCheck(assetId, `${UNREACHABLE} The file is not ${aim} yet.`);
    if (isRefusal(answer)) return fail(ENDED_BY.get(answer.status ?? 0) ?? answer.refused);
    return settle(await refuseMissing(answer, calls.remove));
  }

  async function settle(answer: Asset | Refusal) {
    if (isRefusal(answer)) {
      if (isNotReady(answer)) offerCheck(answer.assetId);
      else fail(answer.refused);
      return;
    }
    if (answer.status === "failed") return fail(answer.failureReason ?? undefined);
    if (answer.status !== "ready") return offerCheck(answer.id);
    return finish(answer);
  }

  const attaching = (isOther: (other: number) => boolean) =>
    [...place.attaching].filter(([other]) => isOther(other)).map(([, ended]) => ended);

  async function finish(asset: Asset, isRepeat = false) {
    let newer = attaching((other) => other > order);
    while (newer.length > 0) {
      await Promise.all(newer);
      newer = attaching((other) => other > order);
    }
    if (isReplaced()) return;
    const older = attaching((other) => other < order);
    const attempt = attachNow(asset, older, isRepeat);
    const ended = attempt.catch(() => {});
    place.attaching.set(order, ended);
    await attempt.finally(() => place.attaching.delete(order));
  }

  async function attachNow(asset: Asset, older: Promise<void>[], isRepeat: boolean) {
    const attached = await answerOf(async () => (await attach(asset)) ?? asset);
    if (isReplaced()) return;
    if (!attached) return offerAttach(asset);
    if (isRefusal(attached)) return fail(attached.refused);
    place.last = order;
    calls.withdraw({ id, field });
    if (!isRepeat) toast.success(done, { id: field, description: undefined });
    if (older.length > 0) {
      void run(async () => {
        await Promise.all(older);
        await finish(asset, true);
      });
    }
  }

  function fail(description?: string) {
    if (isReplaced()) return;
    calls.withdraw({ id });
    toast.error(failed, { id: field, description });
  }

  async function run(step: () => Promise<void>, onRedirect?: () => void) {
    try {
      await step();
    } catch (err) {
      try {
        unstable_rethrow(err);
      } catch (redirect) {
        onRedirect?.();
        throw redirect;
      }
      fail(UNREACHABLE);
    }
  }

  await run(async () => settle(await calls.send(file, { contentId })));
}
