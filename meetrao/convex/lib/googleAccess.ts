/* ─────────────────────────────────────────────────────────────────────────────
   Who may connect Google Calendar.

   Google has not yet approved the calendar scopes, and asked that unverified
   scopes not be shown to production traffic. Until it does, connecting is
   offered only where this says so:

     · GOOGLE_CALENDAR_PUBLIC = "true"   everyone on this deployment (dev and
                                         previews, or production once approved)
     · GOOGLE_CALENDAR_ALLOWLIST         comma-separated account emails,
                                         compared case-insensitively

   Both are Convex deployment env vars, so the check runs where the tokens are,
   and the app cannot be talked out of it. A host who is already connected
   keeps working (and may reconnect) whatever these say: switching the flag off
   must not break bookings that rely on an existing grant.
   ───────────────────────────────────────────────────────────────────────────── */

export type CalendarAccessEnv = { public?: string; allowlist?: string };

export function calendarAccessEnv(): CalendarAccessEnv {
  return { public: process.env.GOOGLE_CALENDAR_PUBLIC, allowlist: process.env.GOOGLE_CALENDAR_ALLOWLIST };
}

/** Whether a host with this account email may start a new connection. */
export function mayConnectGoogle(email: string | null | undefined, env: CalendarAccessEnv = calendarAccessEnv()): boolean {
  if ((env.public ?? "").trim().toLowerCase() === "true") return true;
  const wanted = (email ?? "").trim().toLowerCase();
  if (!wanted) return false;
  return (env.allowlist ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(wanted);
}
