import type { Interval } from "@/lib/booking/slots";

/* ─────────────────────────────────────────────────────────────────────────────
   Busy time from every source a host has, merged.

   Meetrao's own bookings always count. On top of them: Google freebusy when
   the host connected Google Calendar, and the calendar feed when they saved
   one. A host may have both. Each external source is `null` when it is not
   set up or could not be read; the others still apply, so one failing never
   hides the rest. `calendarChecked` is true when at least one external source
   answered, which is what the booking page means by "checked your calendar".
   ───────────────────────────────────────────────────────────────────────────── */

export type BusyResult = { busy: Interval[]; calendarChecked: boolean };

export function mergeBusy(own: Interval[], external: (Interval[] | null)[]): BusyResult {
  const answered = external.filter((s): s is Interval[] => s !== null);
  return { busy: [...own, ...answered.flat()], calendarChecked: answered.length > 0 };
}
