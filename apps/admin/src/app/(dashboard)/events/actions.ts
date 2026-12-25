"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Entitlements, Events } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import type {
  EventFile,
  EventItem,
  EventLocation,
  EventRecording,
  EventSettings,
} from "@/lib/api/types";

function revalidateEvent(): void {
  revalidatePath("/events");
  revalidatePath("/events/[eventId]", "layout");
}

export interface EventInput {
  title: string;
  description?: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  location: EventLocation;
  settings?: Partial<EventSettings>;
}

export interface EventPatch {
  title?: string;
  description?: string;
  startsAt?: string;
  endsAt?: string;
  timeZone?: string;
  location?: EventLocation;
  thumbnailAssetId?: string | null;
  recording?: EventRecording | null;
  status?: "draft" | "published";
  settings?: Partial<EventSettings>;
}

export async function createEventAction(input: EventInput): Promise<EventItem | Refusal> {
  return refusableValue(async () => {
    const event = await Events.createEvent(input, await authHeaders());
    revalidatePath("/events");
    return event;
  });
}

export async function updateEventAction(
  eventId: string,
  patch: EventPatch,
): Promise<EventItem | Refusal> {
  return refusableValue(async () => {
    const event = await Events.updateEvent({ eventId, ...patch }, await authHeaders());
    revalidateEvent();
    return event;
  });
}

export async function setEventPublishedAction(
  eventId: string,
  status: "draft" | "published",
): Promise<Refusal | null> {
  return refusable(async () => {
    await Events.updateEvent({ eventId, status }, await authHeaders());
    revalidateEvent();
  });
}

export async function cancelEventAction(eventId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Events.cancelEvent({ eventId }, await authHeaders());
    revalidateEvent();
  });
}

export async function deleteEventAction(eventId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Events.deleteEvent({ eventId }, await authHeaders());
    revalidatePath("/events");
  });
}

export async function deleteEventAndRedirectAction(eventId: string): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Events.deleteEvent({ eventId }, await authHeaders());
  });
  if (refusal) return refusal;
  revalidatePath("/events");
  redirect("/events");
}

export async function eventCalendarAction(eventId: string): Promise<{ text: string } | Refusal> {
  return refusableValue(async () => ({
    text: await Events.getEventCalendar({ eventId }, await authHeaders()),
  }));
}

export async function eventFilesAction(eventId: string): Promise<EventFile[] | Refusal> {
  return refusableValue(async () => {
    const event = await Events.getEvent({ eventId }, await authHeaders());
    return event.files;
  });
}

export async function addEventAttendeeAction(
  eventId: string,
  orgUserId: string,
): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Entitlements.grantEntitlement(
      { orgUserId, contentId: eventId, expiresAt: null },
      await authHeaders(),
    );
  });
  if (!refusal) revalidateEvent();
  return refusal;
}

export async function removeEventAttendeeAction(
  eventId: string,
  orgUserId: string,
): Promise<Refusal | null> {
  return refusable(async () => {
    await Entitlements.revokeEntitlement({ orgUserId, contentId: eventId }, await authHeaders());
    revalidateEvent();
  });
}

export async function addEventAssetAction(
  eventId: string,
  assetId: string,
  displayName?: string,
): Promise<EventFile[] | Refusal> {
  return refusableValue(async () => {
    const event = await Events.addEventAsset(
      { eventId, assetId, displayName },
      await authHeaders(),
    );
    revalidateEvent();
    return event.files;
  });
}

export async function renameEventAssetAction(
  eventId: string,
  assetId: string,
  displayName: string | null,
): Promise<EventFile[] | Refusal> {
  return refusableValue(async () => {
    const event = await Events.renameEventAsset(
      { eventId, assetId, displayName },
      await authHeaders(),
    );
    revalidateEvent();
    return event.files;
  });
}

export async function removeEventAssetAction(
  eventId: string,
  assetId: string,
): Promise<EventFile[] | Refusal> {
  return refusableValue(async () => {
    const event = await Events.removeEventAsset({ eventId, assetId }, await authHeaders());
    revalidateEvent();
    return event.files;
  });
}

export async function reorderEventAssetsAction(
  eventId: string,
  assetIds: string[],
): Promise<EventFile[] | Refusal> {
  return refusableValue(async () => {
    const event = await Events.reorderEventAssets({ eventId, assetIds }, await authHeaders());
    revalidateEvent();
    return event.files;
  });
}
