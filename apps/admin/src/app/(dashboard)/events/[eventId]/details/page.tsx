import { serverApi } from "@/lib/api/server";
import { redirect } from "next/navigation";

import { getPermissions, requirePermission } from "@/lib/auth/server-permissions";

import { EventDetails } from "../_components/event-details";

export default async function EventDetailsTab({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  if (!(await getPermissions()).has("events:write", eventId)) {
    redirect(`/events/${eventId}/attendees`);
  }
  await requirePermission("events:write", eventId);

  const event = await serverApi.getEvent(eventId);

  return <EventDetails event={event} />;
}
