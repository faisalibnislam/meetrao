import { action, internalAction, internalMutation, internalQuery, query, type ActionCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { fail } from "./lib/errors";
import { currentUserId } from "./lib/auth";
import {
  exchangeCode, refreshAccessToken, revokeToken, fetchAccountEmail, hasCalendarWrite, hasFreeBusy,
  freeBusy, createEvent, deleteEvent, patchEventTime, eventAttendees, consentUrl, GoogleAuthError,
} from "./lib/googleApi";
import { usesVideoLink } from "./lib/locations";
import { assertServerCall } from "./lib/serverSecret";
import { mayConnectGoogle } from "./lib/googleAccess";

/* ─────────────────────────────────────────────────────────────────────────────
   Google Calendar, entirely inside Convex.

   THE RULE: a refresh token never leaves this deployment. Nothing here returns
   one, and nothing returns an access token either. The actions do the Google
   call themselves and return only the result. `calendar_connections` therefore
   needs no privileged channel out, which is what kept it on Supabase.

   Public entry points are scoped by something the caller already legitimately
   holds: a session, or a booking reference (32 hex characters of CSPRNG, the
   guest's only credential). Everything else is internal.

   STARTING a connection is behind the allow-list in lib/googleAccess.ts
   (GOOGLE_CALENDAR_PUBLIC / GOOGLE_CALENDAR_ALLOWLIST): `beginConnect` will
   not build a consent URL and `completeConnect` will not exchange a code for
   anyone it does not cover. A host already connected is never cut off.
   ───────────────────────────────────────────────────────────────────────────── */

const DAY = 24 * 60 * 60 * 1000;

/* ── internal plumbing ─────────────────────────────────────────────────────── */

export const connectionFor = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, a) =>
    await ctx.db.query("calendar_connections").withIndex("by_user", (q) => q.eq("user_id", a.userId)).unique(),
});

export const storeTokens = internalMutation({
  args: {
    userId: v.string(),
    accessToken: v.string(),
    refreshToken: v.union(v.string(), v.null()),
    expiresAtMs: v.number(),
    scopes: v.array(v.string()),
  },
  handler: async (ctx, a) => {
    const c = await ctx.db.query("calendar_connections").withIndex("by_user", (q) => q.eq("user_id", a.userId)).unique();
    if (!c) return false;
    await ctx.db.patch(c._id, {
      access_token: a.accessToken,
      // Google omits the refresh token on re-consent; keeping the old one is
      // the difference between a working connection and a reconnect loop.
      refresh_token: a.refreshToken ?? c.refresh_token,
      token_expires_at: a.expiresAtMs,
      scopes: a.scopes.length ? a.scopes : c.scopes,
      needs_reconnect: false,
      last_error: null,
      last_error_at: null,
      updated_at: Date.now(),
    });
    return true;
  },
});

export const flagReconnect = internalMutation({
  args: { userId: v.string(), message: v.string() },
  handler: async (ctx, a) => {
    const c = await ctx.db.query("calendar_connections").withIndex("by_user", (q) => q.eq("user_id", a.userId)).unique();
    if (!c) return false;
    await ctx.db.patch(c._id, {
      needs_reconnect: true, last_error: a.message, last_error_at: Date.now(), updated_at: Date.now(),
    });
    return true;
  },
});

/**
 * A usable access token for one host, INTERNAL, and it stays internal.
 *
 * Mirrors accessTokenFor() in src/lib/google/connection.ts: use the stored one
 * while it has more than a minute left, otherwise refresh and store. A refusal
 * from Google is unrecoverable, so the connection is flagged and the caller
 * degrades rather than retrying.
 */
type Credentials = { token: string; calendarId: string } | null;

/*
 * The token logic as a plain function, not an action. Every caller used to reach
 * it through ctx.runAction, which starts a separate function invocation in the
 * middle of the one already running: on the booking page that was a nested
 * action plus a nested query before Google was even asked. Called directly, it
 * costs nothing but the work. `row` is the host's connection, already read by
 * the caller when it could fold that read into one it was making anyway.
 */
async function credentialsFrom(
  ctx: ActionCtx,
  userId: string,
  row: Doc<"calendar_connections"> | null,
): Promise<Credentials> {
  const a = { userId };
  if (!row || row.needs_reconnect) return null;

  if (row.access_token && (row.token_expires_at ?? 0) > Date.now() + 60_000) {
    return { token: row.access_token, calendarId: row.calendar_id };
  }
  if (!row.refresh_token) {
    await ctx.runMutation(internal.google.flagReconnect, {
      userId: a.userId, message: "No refresh token: reconnect Google Calendar.",
    });
    return null;
  }

  try {
    const tokens = await refreshAccessToken(row.refresh_token);
    await ctx.runMutation(internal.google.storeTokens, {
      userId: a.userId,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAtMs: tokens.expiresAtMs,
      scopes: tokens.scopes,
    });
    return { token: tokens.accessToken, calendarId: row.calendar_id };
  } catch (cause) {
    const message = cause instanceof GoogleAuthError ? cause.message : "Google Calendar could not be reached.";
    await ctx.runMutation(internal.google.flagReconnect, { userId: a.userId, message });
    return null;
  }
}

/** Reads the connection, then as above. Exported for rsvp.ts, which batches hosts in its own action. */
export async function credentialsFor(ctx: ActionCtx, userId: string): Promise<Credentials> {
  return credentialsFrom(ctx, userId, await ctx.runQuery(internal.google.connectionFor, { userId }));
}

/* ── public entry points ───────────────────────────────────────────────────── */

/**
 * Busy blocks from the host's Google calendar, for the booking page.
 *
 * Keyed by username + slug rather than a host id, and clamped, so it discloses
 * no more than the booking page already does by showing which slots are gone.
 * Returns [] rather than throwing when the calendar cannot be reached. The
 * caller says "we could not check Google" instead of failing the page.
 */
export const busyForHost = action({
  args: { hostId: v.string(), from: v.number(), to: v.number(), secret: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ busy: Array<{ start: number; end: number }>; checked: boolean }> => {
    /* Server only. Without this, anyone holding a host id could read their
       Google busy blocks and spend their Google quota, unthrottled. */
    assertServerCall(a.secret);
    /* ONE read for both questions: is this host bookable, and what is their
       calendar connection. These were a query, then an action that ran a
       second query, one after the other on every booking page. */
    const found = await ctx.runQuery(internal.google.busyContext, { hostId: a.hostId });
    if (!found) return { busy: [], checked: false };

    const now = Date.now();
    const from = Math.max(a.from, now - DAY);
    const to = Math.min(a.to, now + 365 * DAY, from + 90 * DAY);
    if (to <= from) return { busy: [], checked: false };

    const creds = await credentialsFrom(ctx, a.hostId, found.connection);
    if (!creds) return { busy: [], checked: false };

    try {
      const busy = await freeBusy(creds.token, creds.calendarId, from, to);
      return { busy, checked: true };
    } catch {
      return { busy: [], checked: false };
    }
  },
});

export const busyContext = internalQuery({
  args: { hostId: v.string() },
  handler: async (ctx, a) => {
    const host = await ctx.db.query("profiles").withIndex("by_uuid", (q) => q.eq("id", a.hostId)).unique();
    if (!host || host.is_suspended) return null;
    const connection = await ctx.db
      .query("calendar_connections")
      .withIndex("by_user", (q) => q.eq("user_id", a.hostId))
      .unique();
    return { connection };
  },
});

export const bookingByReference = internalQuery({
  args: { reference: v.string() },
  handler: async (ctx, a) => {
    const b = await ctx.db.query("bookings").withIndex("by_reference", (q) => q.eq("reference", a.reference.trim())).unique();
    if (!b) return null;
    const host = await ctx.db.query("profiles").withIndex("by_uuid", (q) => q.eq("id", b.host_id)).unique();
    const invitees = await ctx.db
      .query("booking_invitees").withIndex("by_booking", (q) => q.eq("booking_id", b.id)).collect();
    const meeting = b.meeting_type_id
      ? await ctx.db
          .query("meeting_types")
          .withIndex("by_uuid", (q) => q.eq("id", b.meeting_type_id as string))
          .unique()
      : null;
    return {
      booking: b,
      hostTimezone: host?.timezone ?? "UTC",
      capacity: meeting?.capacity ?? 1,
      invitees: invitees.map((i) => ({ email: i.email, name: i.name })),
    };
  },
});

/**
 * The event a seatmate already made, if there is one.
 *
 * A group meeting is several bookings at one instant. One calendar event
 * between them, not one each: twenty identical entries stacked on a host's
 * Tuesday makes their own calendar unreadable, which is a strange way to
 * thank them for running a workshop.
 *
 * The seats share the event and its Meet link. Guests are not each added to
 * the event as attendees. They get the confirmation email and the .ics, which
 * is what puts it in their own calendar.
 */
export const seatmateEvent = internalQuery({
  args: { hostId: v.string(), meetingTypeId: v.string(), startsAt: v.number() },
  handler: async (ctx, a) => {
    const at = await ctx.db
      .query("bookings")
      .withIndex("by_host_starts", (q) => q.eq("host_id", a.hostId).eq("starts_at", a.startsAt))
      .collect();

    const sibling = at.find(
      (b) => b.status === "confirmed" && b.meeting_type_id === a.meetingTypeId && b.google_event_id !== null,
    );
    return sibling ? { eventId: sibling.google_event_id as string, meetUrl: sibling.meet_url } : null;
  },
});

export const attachEvent = internalMutation({
  args: { reference: v.string(), eventId: v.union(v.string(), v.null()), meetUrl: v.union(v.string(), v.null()) },
  handler: async (ctx, a) => {
    const b = await ctx.db.query("bookings").withIndex("by_reference", (q) => q.eq("reference", a.reference)).unique();
    if (!b) return false;
    /* A null link keeps the one the booking has: the host's saved video link,
       copied on when the booking was made, is the fallback when Google made
       no Meet link (or when a seat lets go of a shared event). */
    await ctx.db.patch(b._id, { google_event_id: a.eventId, meet_url: a.meetUrl ?? b.meet_url, updated_at: Date.now() });
    return true;
  },
});

/**
 * Creates the calendar event for a booking that already exists.
 *
 * Scoped by the booking's reference, the same credential that authorises
 * reading and cancelling it, and refuses if an event is already attached so a
 * leaked reference cannot repoint a booking at another event.
 *
 * Returns a failure rather than throwing: the calendar write comes AFTER the
 * booking exists, and if Google refuses, the booking is still real. The host
 * is told which part failed rather than the guest losing a confirmed meeting.
 */
export const createEventForBooking = action({
  args: { reference: v.string() },
  handler: async (
    ctx,
    a,
  ): Promise<{ ok: true; meetUrl: string | null; guestInvited: boolean } | { ok: false; reason: string }> => {
    /* `guestInvited` is whether Google itself sent this booking's guests the
       invitation. When it did, Meetrao's own emailed invite is left off the
       guest's confirmation, so the meeting is not on their calendar twice. A
       seat joining a seatmate's event is not added as an attendee, so its
       guest still gets Meetrao's invite. */
    const found = await ctx.runQuery(internal.google.bookingByReference, { reference: a.reference });
    if (!found) return { ok: false, reason: "unknown-booking" };
    const { booking, hostTimezone, capacity, invitees } = found;
    if (booking.google_event_id) return { ok: false, reason: "already-attached" };

    /* A seat in a group meeting joins the event its seatmates already have,
       rather than stacking another copy on the host's calendar. */
    if (capacity > 1 && booking.meeting_type_id) {
      const sibling = await ctx.runQuery(internal.google.seatmateEvent, {
        hostId: booking.host_id,
        meetingTypeId: booking.meeting_type_id,
        startsAt: booking.starts_at,
      });
      if (sibling) {
        await ctx.runMutation(internal.google.attachEvent, {
          reference: a.reference, eventId: sibling.eventId, meetUrl: sibling.meetUrl,
        });
        return { ok: true, meetUrl: sibling.meetUrl, guestInvited: false };
      }
    }

    const creds = await credentialsFor(ctx, booking.host_id);
    if (!creds) return { ok: false, reason: "not-connected" };

    const attendees = [{ email: booking.guest_email, name: booking.guest_name }, ...invitees];
    try {
      const event = await createEvent(creds.token, creds.calendarId, {
        summary: booking.host_created ? booking.meeting_name : `${booking.meeting_name}: ${booking.guest_name}`,
        description: booking.guest_note
          ? `Booked through Meetrao.\n\nNote from ${booking.guest_name}:\n${booking.guest_note}`
          : "Booked through Meetrao.",
        startMs: booking.starts_at,
        endMs: booking.ends_at,
        timeZone: hostTimezone,
        attendees,
        /* A phone call or an address gets no Meet link: asking Google for a
           conference on a meeting that happens in a room puts a video link in
           front of a guest who is supposed to turn up somewhere. */
        conference: usesVideoLink(booking.location ?? "google_meet"),
        location: usesVideoLink(booking.location ?? "google_meet") ? "" : (booking.location_detail ?? ""),
      });
      await ctx.runMutation(internal.google.attachEvent, {
        reference: a.reference, eventId: event.eventId, meetUrl: event.meetUrl,
      });
      return { ok: true, meetUrl: event.meetUrl ?? booking.meet_url, guestInvited: true };
    } catch {
      return { ok: false, reason: "api-unavailable" };
    }
  },
});

/**
 * Moves the event for a booking that has already been moved in our own data.
 *
 * Patches the existing event rather than replacing it, so the Meet link the
 * guest already holds keeps working, the promise booking-changed.html makes
 * in as many words. An event that has vanished from the host's calendar is
 * recreated instead, which is the one case where a new Meet link is the
 * honest outcome: there is no old event left to keep.
 *
 * Returns a failure rather than throwing, like its siblings: the booking has
 * already moved by the time this runs, and Google refusing does not un-move it.
 */
export const updateEventForBooking = action({
  args: { reference: v.string() },
  handler: async (
    ctx,
    a,
  ): Promise<
    { ok: true; meetUrl: string | null; recreated: boolean; guestInvited: boolean } | { ok: false; reason: string }
  > => {
    const found = await ctx.runQuery(internal.google.bookingByReference, { reference: a.reference });
    if (!found) return { ok: false, reason: "unknown-booking" };
    const { booking, hostTimezone, invitees } = found;
    // Nothing to move. The booking simply never had an event.
    if (!booking.google_event_id) return { ok: false, reason: "no-event" };

    const creds = await credentialsFor(ctx, booking.host_id);
    if (!creds) return { ok: false, reason: "not-connected" };

    const outcome = await patchEventTime(creds.token, creds.calendarId, booking.google_event_id, {
      startMs: booking.starts_at,
      endMs: booking.ends_at,
      timeZone: hostTimezone,
    });
    if (outcome.outcome === "patched") {
      // Google told the guest of the move only if the guest is on the event.
      const guestInvited = outcome.attendees.includes(booking.guest_email.trim().toLowerCase());
      return { ok: true, meetUrl: booking.meet_url, recreated: false, guestInvited };
    }
    if (outcome.outcome === "failed") return { ok: false, reason: "api-unavailable" };

    // "missing": the host deleted the event in Google. Make a fresh one.
    try {
      const event = await createEvent(creds.token, creds.calendarId, {
        summary: booking.host_created ? booking.meeting_name : `${booking.meeting_name}: ${booking.guest_name}`,
        description: booking.guest_note
          ? `Booked through Meetrao.\n\nNote from ${booking.guest_name}:\n${booking.guest_note}`
          : "Booked through Meetrao.",
        startMs: booking.starts_at,
        endMs: booking.ends_at,
        timeZone: hostTimezone,
        attendees: [{ email: booking.guest_email, name: booking.guest_name }, ...invitees],
        conference: usesVideoLink(booking.location ?? "google_meet"),
        location: usesVideoLink(booking.location ?? "google_meet") ? "" : (booking.location_detail ?? ""),
      });
      await ctx.runMutation(internal.google.attachEvent, {
        reference: a.reference, eventId: event.eventId, meetUrl: event.meetUrl,
      });
      return { ok: true, meetUrl: event.meetUrl ?? booking.meet_url, recreated: true, guestInvited: true };
    } catch {
      return { ok: false, reason: "api-unavailable" };
    }
  },
});

/**
 * Removes the event for a booking. "Already gone" counts as done.
 *
 * `guestNotified` is whether Google sent this booking's guest the
 * cancellation (the event was deleted with sendUpdates while they were on
 * it). When it did, Meetrao's emailed cancellation leaves its own .ics off.
 */
export const deleteEventForBooking = action({
  args: { reference: v.string() },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string; guestNotified: boolean }> => {
    const found = await ctx.runQuery(internal.google.bookingByReference, { reference: a.reference });
    if (!found?.booking.google_event_id) return { ok: true, guestNotified: false };

    /* SEATS SHARE AN EVENT, so one guest leaving a workshop must not delete it
       for the nineteen who are still coming. The booking lets go of the event;
       Google keeps it until the last seat does. */
    if (found.capacity > 1 && found.booking.meeting_type_id) {
      const stillHeld = await ctx.runQuery(internal.google.seatmateEvent, {
        hostId: found.booking.host_id,
        meetingTypeId: found.booking.meeting_type_id,
        startsAt: found.booking.starts_at,
      });
      // seatmateEvent skips cancelled rows, so a match here is another seat
      // that is still coming. This booking has already been cancelled by the
      // time the calendar is touched.
      if (stillHeld) {
        await ctx.runMutation(internal.google.attachEvent, { reference: a.reference, eventId: null, meetUrl: null });
        return { ok: true, guestNotified: false };
      }
    }

    const creds = await credentialsFor(ctx, found.booking.host_id);
    if (!creds) return { ok: false, reason: "not-connected", guestNotified: false };

    /* Who is on the event, read just before it goes: only they hear from
       Google. One event, by its id, attendee emails only. */
    const before = await eventAttendees(creds.token, creds.calendarId, found.booking.google_event_id);
    const outcome = await deleteEvent(creds.token, creds.calendarId, found.booking.google_event_id);
    if (outcome === "failed") return { ok: false, reason: "api-unavailable", guestNotified: false };
    await ctx.runMutation(internal.google.attachEvent, { reference: a.reference, eventId: null, meetUrl: null });
    const guestNotified =
      outcome === "deleted" &&
      Array.isArray(before) &&
      before.includes(found.booking.guest_email.trim().toLowerCase());
    return { ok: true, guestNotified };
  },
});

/* ── connect and disconnect ────────────────────────────────────────────────── */

export const upsertConnection = internalMutation({
  args: {
    userId: v.string(),
    googleAccountEmail: v.union(v.string(), v.null()),
    accessToken: v.string(),
    refreshToken: v.union(v.string(), v.null()),
    expiresAtMs: v.number(),
    scopes: v.array(v.string()),
  },
  handler: async (ctx, a) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("calendar_connections").withIndex("by_user", (q) => q.eq("user_id", a.userId)).unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        google_account_email: a.googleAccountEmail,
        access_token: a.accessToken,
        refresh_token: a.refreshToken ?? existing.refresh_token,
        token_expires_at: a.expiresAtMs,
        scopes: a.scopes,
        needs_reconnect: false,
        last_error: null,
        last_error_at: null,
        updated_at: now,
      });
      return existing.id;
    }

    const id = crypto.randomUUID();
    await ctx.db.insert("calendar_connections", {
      id, user_id: a.userId, provider: "google",
      google_account_email: a.googleAccountEmail, calendar_id: "primary",
      access_token: a.accessToken, refresh_token: a.refreshToken, token_expires_at: a.expiresAtMs,
      scopes: a.scopes, needs_reconnect: false, last_error: null, last_error_at: null,
      created_at: now, updated_at: now,
    });
    await ctx.db.insert("admin_activity", {
      id: crypto.randomUUID(), actor_id: a.userId, kind: "calendar_connected",
      summary: `Connected ${a.googleAccountEmail ?? "a Google calendar"}`, created_at: now,
    });
    return id;
  },
});

/**
 * Whether the signed-in caller may start (or redo) a connection: the
 * allow-list, or a connection they already have.
 */
export const connectCaller = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await currentUserId(ctx);
    if (!userId) return null;
    const profile = await ctx.db.query("profiles").withIndex("by_uuid", (q) => q.eq("id", userId)).unique();
    if (!profile) return null;
    const existing = await ctx.db
      .query("calendar_connections").withIndex("by_user", (q) => q.eq("user_id", userId)).unique();
    return { userId, mayConnect: Boolean(existing) || mayConnectGoogle(profile.email) };
  },
});

/**
 * The start of the flow: the consent URL, built here so the scope list has
 * one home (lib/googleApi.ts CALENDAR_SCOPES), and refused for anyone the
 * allow-list does not cover. `state` is the caller's CSRF value; the redirect
 * URI must be one registered on the OAuth client, which Google checks.
 */
export const beginConnect = action({
  args: { redirectUri: v.string(), state: v.string() },
  handler: async (ctx, a): Promise<{ ok: true; url: string } | { ok: false; reason: string }> => {
    const caller = await ctx.runQuery(internal.google.connectCaller, {});
    if (!caller) fail("Not signed in.", "UNAUTHENTICATED");
    if (!caller.mayConnect) return { ok: false, reason: "not-available" };
    return { ok: true, url: consentUrl(a.redirectUri, a.state) };
  },
});

/**
 * The OAuth callback's other half: exchange the code and store the tokens.
 *
 * The CODE is what authorises this. It is single-use, arrives from Google via
 * our own registered redirect URI, and the caller must also be signed in, so
 * the tokens can only ever be attached to the caller's own account.
 */
export const completeConnect = action({
  args: { code: v.string(), redirectUri: v.string() },
  handler: async (ctx, a): Promise<{ ok: true; email: string | null } | { ok: false; reason: string }> => {
    const caller = await ctx.runQuery(internal.google.connectCaller, {});
    if (!caller) fail("Not signed in.", "UNAUTHENTICATED");
    // The allow-list, enforced here as well as at the start: a code obtained
    // some other way must not become a stored grant.
    if (!caller.mayConnect) return { ok: false, reason: "not-available" };
    const userId = caller.userId;

    let tokens;
    try {
      tokens = await exchangeCode(a.code, a.redirectUri);
    } catch {
      return { ok: false, reason: "exchange-failed" };
    }
    if (!hasCalendarWrite(tokens.scopes) || !hasFreeBusy(tokens.scopes)) {
      // Not stored: a partial grant would fail on the first booking. Revoked
      // so it does not linger in the host's Google account either.
      await revokeToken(tokens.refreshToken ?? tokens.accessToken);
      return { ok: false, reason: "missing-scope" };
    }

    const email = await fetchAccountEmail(tokens.accessToken);
    await ctx.runMutation(internal.google.upsertConnection, {
      userId,
      googleAccountEmail: email,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAtMs: tokens.expiresAtMs,
      scopes: tokens.scopes,
    });
    return { ok: true, email };
  },
});

export const takeTokensForRevoke = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, a) => {
    const c = await ctx.db.query("calendar_connections").withIndex("by_user", (q) => q.eq("user_id", a.userId)).unique();
    if (!c) return null;
    const tokens = { refresh: c.refresh_token, access: c.access_token };
    await ctx.db.delete(c._id);
    return tokens;
  },
});

/**
 * Disconnect: take the token, then revoke it.
 *
 * `takeTokensForRevoke` reads and deletes in ONE transaction and hands the
 * token back, which is what makes the order safe. Deleting the row on its own
 * would leave the grant alive in the host's Google account with nothing left
 * to revoke it with. The UI would say "disconnected", the calendar would be
 * unreachable, and the grant would quietly survive.
 *
 * The revoke never throws and never hangs, so a bad afternoon at Google cannot
 * block a host disconnecting. It can still leave a grant standing if this
 * action dies between the two steps; that is the residual, and it is why
 * revokeToken has a timeout rather than a retry.
 */
export const disconnect = action({
  args: {},
  handler: async (ctx): Promise<{ ok: true; revoked: string }> => {
    const userId = await ctx.runQuery(internal.google.callerId, {});
    if (!userId) fail("Not signed in.", "UNAUTHENTICATED");

    const tokens = await ctx.runMutation(internal.google.takeTokensForRevoke, { userId });
    if (!tokens) return { ok: true, revoked: "nothing-to-revoke" };

    const outcome = await revokeToken(tokens.refresh ?? tokens.access ?? "");
    return { ok: true, revoked: outcome };
  },
});

/** An admin disconnecting someone else's calendar, or account removal doing it. */
export const disconnectFor = action({
  args: { userId: v.string() },
  handler: async (ctx, a): Promise<{ ok: true; revoked: string }> => {
    const userId = await ctx.runQuery(internal.google.callerId, {});
    if (!userId) fail("Not signed in.", "UNAUTHENTICATED");

    const caller = await ctx.runQuery(internal.google.profileOf, { userId });
    // Your own, or an admin acting on someone else's. Nothing else.
    if (userId !== a.userId && !caller?.is_admin) fail("Not permitted.", "FORBIDDEN");

    const tokens = await ctx.runMutation(internal.google.takeTokensForRevoke, { userId: a.userId });
    if (!tokens) return { ok: true, revoked: "nothing-to-revoke" };
    const outcome = await revokeToken(tokens.refresh ?? tokens.access ?? "");
    return { ok: true, revoked: outcome };
  },
});

/**
 * The caller's profile id, for use from an ACTION.
 *
 * Actions have no `ctx.db`, so they cannot call `currentUserId` themselves,
 * and `identity.subject` is "<userId>|<sessionId>", which is not what any row
 * in this database is keyed by. Three actions in this file used the raw
 * subject, and every one of them failed silently:
 *
 *   · `completeConnect` stored a fresh connection under a key no screen reads,
 *     so reconnecting a calendar appeared to do nothing;
 *   · `disconnect` looked up a row that could not match, found none, and
 *     reported "nothing-to-revoke" as success;
 *   · `disconnectFor` resolved no profile, so its admin check saw a non-admin
 *     acting on someone else and refused every caller with FORBIDDEN.
 *
 * `ctx.runQuery` from an action carries the caller's identity, so this is the
 * same answer `requireProfile` gives the queries next door.
 */
export const callerId = internalQuery({
  args: {},
  handler: async (ctx) => await currentUserId(ctx),
});

export const profileOf = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, a) =>
    await ctx.db.query("profiles").withIndex("by_uuid", (q) => q.eq("id", a.userId)).unique(),
});

/**
 * What Settings, onboarding and the dashboard show: whether "Connect Google
 * Calendar" is offered at all (`available`, the allow-list or an existing
 * connection), and the connection's state. Never a token.
 */
export const statusOwn = query({
  args: {},
  handler: async (ctx) => {
    const userId = await currentUserId(ctx);
    if (!userId) return null;
    const profile = await ctx.db.query("profiles").withIndex("by_uuid", (q) => q.eq("id", userId)).unique();
    if (!profile) return null;
    const c = await ctx.db.query("calendar_connections").withIndex("by_user", (q) => q.eq("user_id", userId)).unique();
    return {
      available: Boolean(c) || mayConnectGoogle(profile.email),
      connected: Boolean(c),
      email: c?.google_account_email ?? null,
      needsReconnect: c?.needs_reconnect ?? false,
      lastError: c?.last_error ?? null,
    };
  },
});

/**
 * Account removal's half: take the grant and revoke it at Google. Scheduled
 * by admin.purgeAccount, which leaves the row for this to take (so the token
 * never travels as a scheduled function's argument).
 */
export const revokeFor = internalAction({
  args: { userId: v.string() },
  handler: async (ctx, a): Promise<string> => {
    const tokens = await ctx.runMutation(internal.google.takeTokensForRevoke, { userId: a.userId });
    if (!tokens) return "nothing-to-revoke";
    return await revokeToken(tokens.refresh ?? tokens.access ?? "");
  },
});
