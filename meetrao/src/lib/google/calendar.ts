import "server-only";

import type { Interval } from "@/lib/booking/slots";
import { convexAnonymous, serverSecret } from "@/lib/convex/server";
import { api } from "@/convex/_generated/api";

/* ─────────────────────────────────────────────────────────────────────────────
   Google Calendar.

   Optional: only for a host who connected Google Calendar. On confirmation
   Meetrao creates a single event on the host's primary calendar and adds the
   guest as an ATTENDEE, with sendUpdates:'all' so Google issues the
   invitation (and Meetrao's own emailed .ics is then left off). The meeting name, description and Meet link
   therefore appear on both calendars, and cancelling patches or deletes that
   same event so neither side accumulates a stale invitation.

   Every failure path is handled and named, because a silent calendar-write
   failure on a live booking is the worst outcome in the product.

   The HTTP calls themselves live in convex/google.ts, next to the tokens. What
   is left here is the vocabulary the UI speaks (the failure kinds and their
   copy) plus three thin calls.
   ───────────────────────────────────────────────────────────────────────────── */

export type CalendarFailure =
  | "not-connected"
  | "token-expired"
  | "scope-insufficient"
  | "api-unavailable"
  | "already-deleted"
  | "rate-limited";

export class CalendarError extends Error {
  constructor(
    readonly kind: CalendarFailure,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The host's busy times from Google freebusy. Throws when the host has no
 * connection or Google could not be asked, so the caller can merge what the
 * other sources said and fall back as it does for the feed.
 */
export async function busyPeriods(userId: string, from: Date, to: Date): Promise<Interval[]> {
  // The guest path has no session, so this goes through the anonymous client.
  // The action clamps the window and never returns a token.
  const r = await convexAnonymous().action(api.google.busyForHost, {
    hostId: userId,
    from: from.getTime(),
    to: to.getTime(),
    secret: serverSecret(),
  });
  if (!r.checked) throw new CalendarError("api-unavailable", "Google Calendar could not be reached.");
  return r.busy.map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
}

/* Both are keyed by the booking's REFERENCE rather than a user id and an event
   id, because the action reads the booking, the host and the tokens for
   itself. Nothing has to be handed to it, and no token comes back. */

export async function createEventForBooking(
  reference: string,
): Promise<{ meetUrl: string | null; guestInvited: boolean } | { failure: CalendarFailure }> {
  const r = await convexAnonymous().action(api.google.createEventForBooking, { reference });
  if (r.ok) return { meetUrl: r.meetUrl, guestInvited: r.guestInvited };
  const map: Record<string, CalendarFailure> = {
    "not-connected": "not-connected",
    "api-unavailable": "api-unavailable",
    "already-attached": "api-unavailable",
    "unknown-booking": "api-unavailable",
  };
  return { failure: map[r.reason] ?? "api-unavailable" };
}

/**
 * Moves the event to match a booking that has already moved.
 *
 * "This booking never had an event" is not a failure worth telling anyone
 * about, a host with no calendar connected books perfectly well without one,
 * so it comes back as `ok` with no Meet link and `hadEvent: false`.
 */
export async function updateEventForBooking(
  reference: string,
): Promise<{ meetUrl: string | null; hadEvent: boolean; guestInvited: boolean } | { failure: CalendarFailure }> {
  const r = await convexAnonymous().action(api.google.updateEventForBooking, { reference });
  if (r.ok) return { meetUrl: r.meetUrl, hadEvent: true, guestInvited: r.guestInvited };
  if (r.reason === "no-event") return { meetUrl: null, hadEvent: false, guestInvited: false };
  const map: Record<string, CalendarFailure> = {
    "not-connected": "not-connected",
    "api-unavailable": "api-unavailable",
    "unknown-booking": "api-unavailable",
  };
  return { failure: map[r.reason] ?? "api-unavailable" };
}

/**
 * Removes the event. `guestNotified` says Google sent the guest the
 * cancellation, so Meetrao's email leaves its own .ics off.
 */
export async function deleteEventForBooking(
  reference: string,
): Promise<{ outcome: "ok" | CalendarFailure; guestNotified: boolean }> {
  try {
    const r = await convexAnonymous().action(api.google.deleteEventForBooking, { reference });
    if (r.ok) return { outcome: "ok", guestNotified: r.guestNotified };
    return { outcome: (r.reason as CalendarFailure) ?? "api-unavailable", guestNotified: false };
  } catch {
    return { outcome: "api-unavailable", guestNotified: false };
  }
}

/**
 * What a booking's emails need from the calendar write: the link to send
 * (Google's Meet link, else the one already on the booking), what Google did
 * (so the .ics is not sent twice), and a warning worth showing. A host with no
 * Google connection is not a warning: that is the ordinary case.
 */
export function googleOutcome(
  event: { meetUrl: string | null; guestInvited: boolean } | { failure: CalendarFailure },
  fallbackMeetUrl: string | null,
): { meetUrl: string | null; google: { host: boolean; guests: boolean } | undefined; calendarWarning: string | null } {
  if ("failure" in event) {
    return {
      meetUrl: fallbackMeetUrl,
      google: undefined,
      calendarWarning: event.failure === "not-connected" ? null : event.failure,
    };
  }
  return {
    meetUrl: event.meetUrl ?? fallbackMeetUrl,
    google: { host: true, guests: event.guestInvited },
    calendarWarning: null,
  };
}

/** The same, for a move: nothing from Google when the booking had no event. */
export function movedOutcome(
  update: { meetUrl: string | null; hadEvent: boolean; guestInvited: boolean } | { failure: CalendarFailure },
  fallbackMeetUrl: string | null,
): { meetUrl: string | null; google: { host: boolean; guests: boolean } | undefined; calendarWarning: string | null } {
  if ("failure" in update) {
    return {
      meetUrl: fallbackMeetUrl,
      google: undefined,
      calendarWarning: "The meeting has moved, but Google Calendar did not confirm the new time.",
    };
  }
  if (!update.hadEvent) return { meetUrl: fallbackMeetUrl, google: undefined, calendarWarning: null };
  return {
    meetUrl: update.meetUrl ?? fallbackMeetUrl,
    google: { host: true, guests: update.guestInvited },
    calendarWarning: null,
  };
}
