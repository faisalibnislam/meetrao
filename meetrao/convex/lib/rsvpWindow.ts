/* ─────────────────────────────────────────────────────────────────────────────
   Which bookings the RSVP sweep (convex/rsvp.ts) asks Google about, and in
   what order. Pure, so the rules are tested without a database.
   ───────────────────────────────────────────────────────────────────────────── */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** How far ahead to look. Past this, an answer costs a request and changes nothing. */
export const RSVP_HORIZON_MS = 14 * DAY;

/** How often one booking is re-asked about. */
export const RSVP_RECHECK_MS = 3 * HOUR;

/** Google requests per sweep (hourly), across all hosts. */
export const RSVP_PER_SWEEP = 200;

export type RsvpCandidate = {
  id: string;
  hostId: string;
  eventId: string;
  guestEmail: string;
  syncedAt: number | null;
};

type BookingLike = {
  status: string;
  google_event_id: string | null;
  host_created: boolean;
  guest_rsvp_synced_at: number | null;
};

/**
 * A confirmed booking with a Google event Meetrao created, not checked in the
 * last three hours. Host-created meetings carry invitees rather than one guest
 * of record, and the host already knows who is coming.
 */
export function needsRsvpCheck(b: BookingLike, now: number): boolean {
  return (
    b.status === "confirmed" &&
    b.google_event_id !== null &&
    !b.host_created &&
    (b.guest_rsvp_synced_at === null || b.guest_rsvp_synced_at < now - RSVP_RECHECK_MS)
  );
}

/** Never-checked first, then the longest since a check. */
export function oldestFirst(rows: RsvpCandidate[]): RsvpCandidate[] {
  return [...rows].sort((a, b) => (a.syncedAt ?? 0) - (b.syncedAt ?? 0));
}
