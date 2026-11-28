import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { attendeeResponse } from "./lib/googleApi";
import { notifyBookingDeclined } from "./lib/effects";
import { credentialsFor } from "./google";
import { needsRsvpCheck, oldestFirst, RSVP_HORIZON_MS, RSVP_PER_SWEEP, type RsvpCandidate } from "./lib/rsvpWindow";

/* ─────────────────────────────────────────────────────────────────────────────
   Did the guest accept?

   `bookings.guest_rsvp` and its two timestamps have existed since the port and
   nothing ever wrote them, so a host learned that a guest had declined only by
   looking in their own calendar, or by sitting in an empty Meet.

   WHAT THIS READS, AND WHAT IT DOES NOT. One request per booking, for the
   event id stored on that booking, asking only for the attendee list. It reads
   events MEETRAO ITSELF CREATED and nothing else: there is no listing, no
   search, no free text, and `fields` keeps even the title of our own event out
   of the response. The published copy says this in the same words, because a
   privacy promise that is narrower than the code is the kind of thing people
   discover rather than read.

   A DECLINE IS NOT A CANCELLATION. The booking stands and the slot stays held.
   Declining in Google and cancelling through the link are different acts by
   different means, and a host who cannot tell them apart will cancel the wrong
   meeting. The host is told once, and decides.
   ───────────────────────────────────────────────────────────────────────────── */

/** Bookings read per `due` page. The sweep keeps paging until the window is done. */
const PAGE = 200;

/** A ceiling on pages per sweep, so a runaway loop cannot spin forever (200 × 100 = 20,000 bookings). */
const MAX_PAGES = 100;

/** Google's own vocabulary. `needsAction` means they have not answered. */
const ANSWERS = ["needsAction", "accepted", "declined", "tentative"];

/**
 * One page of the window's bookings that are due a check.
 *
 * EVERY booking in the window, a page at a time, the way reminders.claimDue
 * reads it. This used to take the first 200 bookings by start time and filter
 * them in memory: past 200 bookings starting in the next fortnight across all
 * hosts, the later ones were never checked at all. `now` is fixed by the
 * sweep for all its pages, because a paginated query must ask for the same
 * range every time or its cursor means nothing.
 */
export const due = internalQuery({
  args: { now: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, a): Promise<{ rows: RsvpCandidate[]; cursor: string; isDone: boolean }> => {
    const page = await ctx.db
      .query("bookings")
      .withIndex("by_starts", (q) => q.gt("starts_at", a.now).lte("starts_at", a.now + RSVP_HORIZON_MS))
      .paginate({ numItems: PAGE, cursor: a.cursor });

    const rows = page.page
      .filter((b) => needsRsvpCheck(b, a.now))
      .map((b) => ({
        id: b.id,
        hostId: b.host_id,
        eventId: b.google_event_id as string,
        guestEmail: b.guest_email,
        syncedAt: b.guest_rsvp_synced_at,
      }));
    return { rows, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Records an answer, and tells the host the first time it is "no".
 *
 * `guest_rsvp_notified_at` is what keeps the telling to once: a guest who
 * declines, is re-asked three hours later and still declines has not declined
 * twice. The claim-then-act shape is the welcome email's, for the same reason.
 */
export const record = internalMutation({
  args: { id: v.string(), status: v.union(v.string(), v.null()) },
  handler: async (ctx, a) => {
    const b = await ctx.db.query("bookings").withIndex("by_uuid", (q) => q.eq("id", a.id)).unique();
    if (!b) return false;

    const status = a.status && ANSWERS.includes(a.status) ? a.status : null;
    const now = Date.now();
    const patch: Record<string, unknown> = {
      guest_rsvp: status,
      guest_rsvp_synced_at: now,
      updated_at: now,
    };

    const newlyDeclined = status === "declined" && b.guest_rsvp !== "declined" && !b.guest_rsvp_notified_at;
    if (newlyDeclined) patch.guest_rsvp_notified_at = now;

    await ctx.db.patch(b._id, patch);

    if (newlyDeclined) {
      const after = (await ctx.db.get(b._id))!;
      await notifyBookingDeclined(ctx, after);
    }
    return newlyDeclined;
  },
});

/**
 * The cron's entry point.
 *
 * An event that has vanished from Google is left alone rather than cancelled:
 * a host who deleted the event may have meant to, and this sweep is not the
 * place to decide that a meeting is over.
 */
export const sweep = internalAction({
  args: {},
  handler: async (ctx): Promise<{ due: number; checked: number; declined: number }> => {
    const now = Date.now();
    const all: RsvpCandidate[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const r: { rows: RsvpCandidate[]; cursor: string; isDone: boolean } = await ctx.runQuery(internal.rsvp.due, {
        now,
        cursor,
      });
      all.push(...r.rows);
      if (r.isDone) break;
      cursor = r.cursor;
    }
    if (all.length === 0) return { due: 0, checked: 0, declined: 0 };

    /* The least recently checked first, and a ceiling per sweep. Whatever
       misses this hour's ceiling is first in line next hour, so every booking
       is reached however many there are. */
    const rows = oldestFirst(all).slice(0, RSVP_PER_SWEEP);

    /* One token per host, not per booking: a host with six meetings this week
       is one credential, and refreshing it six times is six ways to trip a
       rate limit. */
    const creds = new Map<string, { token: string; calendarId: string } | null>();
    let checked = 0;
    let declined = 0;

    for (const row of rows) {
      if (!creds.has(row.hostId)) creds.set(row.hostId, await credentialsFor(ctx, row.hostId));
      const cred = creds.get(row.hostId);
      if (!cred) continue;

      const answer = await attendeeResponse(cred.token, cred.calendarId, row.eventId, row.guestEmail);
      if (answer === "failed" || answer === "missing") continue;

      checked++;
      const wasDeclined = await ctx.runMutation(internal.rsvp.record, { id: row.id, status: answer.status });
      if (wasDeclined) declined++;
    }

    return { due: all.length, checked, declined };
  },
});
