import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { hasEnded, requestTime } from "../../_lib/event-time";
import { AttendeesTable } from "../_components/attendees-table";

function addBlockedReason(
  event: { status: string; endsAt: string; settings: { capacity: number | null } },
  attendees: number,
  now: number,
): string | null {
  if (event.status !== "published") return "Publish the event to add people.";
  if (hasEnded(event, now)) return "The event has ended.";
  if (event.settings.capacity !== null && attendees >= event.settings.capacity) {
    return "The event is full. Raise its capacity to add people.";
  }
  return null;
}

export default async function EventAttendeesTab({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { eventId } = await params;
  const { permissions } = await requirePermission("events:read", eventId);
  const listParams = parseListParams(await searchParams, { pageSize: 20, initialSort: [] });

  const [event, analytics, page] = await Promise.all([
    serverApi.getEvent(eventId),
    serverApi.eventAnalytics(eventId),
    serverApi.eventAttendees(eventId, listParams),
  ]);
  const canRun = permissions.has("events:write", eventId) && event.status !== "canceled";
  const canAdd = canRun && permissions.has("people:read");

  return (
    <AttendeesTable
      eventId={eventId}
      rows={page.rows}
      total={page.total}
      params={listParams}
      canRemove={canRun}
      canAdd={canAdd}
      addBlockedReason={addBlockedReason(event, analytics.attendees, requestTime())}
      notifies={event.settings.notifications}
    />
  );
}
