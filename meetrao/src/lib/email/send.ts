import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";
import { Resend } from "resend";
import { env, siteUrl } from "@/lib/env";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { buildInvite, type InviteMethod } from "@/lib/calendar/invite";
import type { Profile } from "@/lib/types";

/* ─────────────────────────────────────────────────────────────────────────────
   Transactional email.

   `src/emails/*.html` are the design's send-ready files, used as-is: table
   based, styles inlined, under 10KB each, tested against real mail clients.
   They are not rebuilt in JSX and not passed through a mail-component library.
   A div-based rewrite breaks Outlook.

   Three rules the design is explicit about:

     · Escape every merge value. A guest controls their own name and the note
       field; unescaped, a note can close a table cell and rewrite the email.
     · Host mail respects the five notification preferences. Guest mail never
       does, confirmations and cancellations are transactional. The guest
       senders below take no preference parameter at all, which is the cleanest
       way to guarantee it.
     · Default to sending when a preference cannot be read. A database blip
       should not silently mute a notification nobody turned off.
   ───────────────────────────────────────────────────────────────────────────── */

type TemplateName =
  | "welcome"
  | "booking-new-host"
  | "booking-new-guest"
  | "booking-changed"
  | "booking-cancelled";

const cache = new Map<string, string>();

function template(name: TemplateName): string {
  const hit = cache.get(name);
  if (hit) return hit;
  // next.config.ts traces src/emails into the deployment; without that include
  // this read succeeds locally and fails in production.
  const html = readFileSync(path.join(process.cwd(), "src", "emails", `${name}.html`), "utf8");
  cache.set(name, html);
  return html;
}

/** HTML-escapes a merge value. Applied to every substitution without exception. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function render(name: TemplateName, fields: Record<string, string>): string {
  let html = template(name);

  for (const [key, value] of Object.entries(fields)) {
    html = html.split(`{{${key}}}`).join(escapeHtml(value));
  }

  // A field left unfilled would ship "{{guest_name}}" to a real inbox. Fail
  // here instead, where it is a caught error rather than an embarrassment.
  const missed = html.match(/\{\{[a-z_]+\}\}/g);
  if (missed) {
    throw new Error(`Email template ${name} has unfilled fields: ${[...new Set(missed)].join(", ")}`);
  }

  return html;
}

let client: Resend | null = null;
function resend(): Resend {
  client ??= new Resend(env().RESEND_API_KEY);
  return client;
}

type SendInput = {
  to: string;
  subject: string;
  html: string;
  /** A calendar invitation (.ics) to attach: what puts the meeting on calendars. */
  invite?: { ics: string; method: InviteMethod };
  /** One key per booking event and recipient, so a retry sends once. */
  idempotencyKey?: string;
  /** Transactional mail must not carry List-Unsubscribe. */
  marketing?: boolean;
};

export type SendResult = { sent: boolean; error?: string };

async function deliver({ to, subject, html, idempotencyKey, marketing, invite }: SendInput): Promise<SendResult> {
  try {
    const e = env();
    const { error } = await resend().emails.send(
      {
        from: e.EMAIL_FROM,
        to,
        subject,
        html,
        /* Mail clients look for text/calendar with a METHOD to treat the
           attachment as an invitation (an "Add to calendar" card, or straight
           onto the calendar) rather than as a file. */
        attachments: invite
          ? [
              {
                filename: invite.method === "CANCEL" ? "cancel.ics" : "invite.ics",
                content: Buffer.from(invite.ics, "utf8"),
                contentType: `text/calendar; charset=UTF-8; method=${invite.method}`,
              },
            ]
          : undefined,
        headers: marketing
          ? { "List-Unsubscribe": `<${siteUrl()}/settings/notifications>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
          : undefined,
      },
      idempotencyKey ? { idempotencyKey } : undefined,
    );
    return error ? { sent: false, error: error.message } : { sent: true };
  } catch (cause) {
    return { sent: false, error: cause instanceof Error ? cause.message : "Email failed to send." };
  }
}

/** Footer values every template shares. */
function chrome() {
  return {
    // Absolute, and a PNG. Email clients do not render SVG, Gmail and Outlook
    // drop it entirely, and a relative path has no page to be relative to.
    logo_url: `${siteUrl()}/brand/meetrao-email-logo.png`,
    // No `|| "Meetrao"` fallback: a footer with the company name and no
    // address is not a compliant footer, and quietly substituting one hides
    // the fault. Env() guarantees a real value, see `optional` in env.ts.
    postal_address: env().EMAIL_POSTAL_ADDRESS,
    preferences_url: `${siteUrl()}/settings/notifications`,
    unsubscribe_url: `${siteUrl()}/settings/notifications`,
  };
}

function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] || full.trim() || "there";
}

/* ── host mail ──────────────────────────────────────────────────────────── */

/**
 * Sent once the email is confirmed, or straight after a Google sign-up.
 *
 * The design's table marks this as honouring preferences, but none of the five
 * switches names it and gating it on "Product news" (off by default) would
 * silence a message the host's own action just triggered. It is sent as account
 * mail, carrying the preferences and unsubscribe footer. Worth a decision.
 */
export async function sendWelcome(profile: Profile): Promise<SendResult> {
  return deliver({
    to: profile.email,
    subject: "Welcome to Meetrao: your link is ready",
    marketing: true,
    idempotencyKey: `welcome:${profile.id}`,
    html: render("welcome", {
      ...chrome(),
      first_name: firstName(profile.full_name || profile.username),
      booking_url: `meetrao.com/${profile.username}`,
      onboarding_url: `${siteUrl()}/onboarding/1`,
    }),
  });
}

export type BookingMail = {
  bookingId: string;
  reference: string;
  meetingName: string;
  guestName: string;
  guestEmail: string;
  guestNote: string;
  hostName: string;
  hostEmail: string;
  startLong: string;
  startShort: string;
  hostTimezoneLabel: string;
  guestTimezoneLabel: string;
  durationLabel: string;
  meetUrl: string;
  /** The "Where" line as the guest should read it: a link, a number, a room. */
  where: string;
  /** The meeting's own times, for the calendar invitation. */
  startsAt: Date;
  endsAt: Date;
  /** The booking's revision: the invitation's SEQUENCE. */
  sequence: number;
  /** Everyone else invited alongside the guest of record. */
  otherGuests?: { name: string; email: string }[];
  /**
   * What Google Calendar already did for this change, when the host has it
   * connected. `host`: the event is on (or was removed from) the host's own
   * calendar by Google. `guests`: Google sent the guests the invitation, the
   * update or the cancellation itself (sendUpdates: "all"). Either one leaves
   * Meetrao's own .ics off that recipient's email, so nobody gets the meeting
   * twice. Absent means Google did nothing, and every email carries its .ics.
   */
  google?: { host: boolean; guests: boolean };
};

/**
 * The .ics to attach to one recipient's email, or none when Google Calendar
 * has already put this change on their calendar. Pure; pinned by a test.
 */
export function inviteAttachment(
  mail: BookingMail,
  to: "host" | "guest",
  method: InviteMethod,
): { ics: string; method: InviteMethod } | undefined {
  const byGoogle = to === "host" ? mail.google?.host : mail.google?.guests;
  if (byGoogle) return undefined;
  return { method, ics: inviteFor(mail, to, method) };
}

/**
 * The invitation attached to a booking email.
 *
 * The guest's copy is organised by the host, so an accept or decline from the
 * guest's calendar goes to the host. The host's copy is organised by Meetrao,
 * with the host already accepted: Gmail and Outlook ignore an invitation that
 * names the recipient as its own organiser.
 */
export function inviteFor(mail: BookingMail, to: "host" | "guest", method: InviteMethod): string {
  const guests = [{ name: mail.guestName, email: mail.guestEmail }, ...(mail.otherGuests ?? [])];
  const manage = `${siteUrl()}/booking/${mail.reference}`;
  const join = mail.meetUrl ? `Join: ${mail.meetUrl}` : mail.where ? `Where: ${mail.where}` : null;
  const description = [
    join,
    to === "host" && mail.guestNote ? `Note from ${mail.guestName}: ${mail.guestNote}` : null,
    `Booked through Meetrao. Details, rescheduling and cancelling: ${manage}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return buildInvite({
    method,
    reference: mail.reference,
    sequence: mail.sequence,
    start: mail.startsAt,
    end: mail.endsAt,
    summary: to === "host" ? `${mail.meetingName}: ${mail.guestName}` : `${mail.meetingName} with ${mail.hostName}`,
    description,
    location: mail.meetUrl || mail.where,
    url: manage,
    organizer:
      to === "guest" && mail.hostEmail
        ? { name: mail.hostName, email: mail.hostEmail }
        : { name: "Meetrao", email: SUPPORT_EMAIL },
    attendees:
      to === "host"
        ? [{ name: mail.hostName, email: mail.hostEmail, accepted: true }, ...guests]
        : guests,
  });
}

/**
 * The sentence that says where the calendar entry comes from: Google Calendar
 * (when the host has it connected and Google handled this change for this
 * recipient) or the .ics attached to this email. Pure; pinned by a test.
 */
export function calendarNote(
  mail: Pick<BookingMail, "google" | "guestName">,
  to: "host" | "guest",
  kind: "new" | "moved" | "cancelled",
): string {
  const guestFirst = firstName(mail.guestName);
  const byGoogle = to === "host" ? mail.google?.host : mail.google?.guests;
  if (to === "host") {
    if (kind === "new") {
      if (byGoogle) {
        return mail.google?.guests
          ? `It is on your Google Calendar already, and ${guestFirst} has been invited to it from there.`
          : `It is on your Google Calendar already, and ${guestFirst} has been sent a calendar invite.`;
      }
      return `The calendar invite is attached, so your calendar app can add it. ${guestFirst} has been sent an invite too.`;
    }
    if (kind === "moved") {
      return byGoogle
        ? "The event has been moved on your Google Calendar."
        : "The attached calendar update moves it in your calendar.";
    }
    return byGoogle
      ? "The event has been removed from your Google Calendar."
      : "The attached calendar update removes it from your calendar.";
  }
  if (kind === "new") {
    return byGoogle
      ? "Google Calendar is sending you the invitation separately, so you can accept it there."
      : "The calendar invite is attached so you can add it to your calendar.";
  }
  if (kind === "moved") {
    return byGoogle
      ? "Google Calendar has sent you the updated invitation."
      : "The attached calendar update moves it in your calendar.";
  }
  return byGoogle
    ? "Google Calendar has sent you the cancellation."
    : "The attached calendar update removes it from your calendar.";
}

function bookingUrls(reference: string) {
  const base = `${siteUrl()}/booking/${reference}`;
  return { gcal_url: `${base}/gcal`, ics_url: `${base}/ics`, cancel_url: `${base}/cancel` };
}

/**
 * The "Where" line and the button above it.
 *
 * A video link is a thing to click; an address is not. When there is nothing
 * to join, the button points at the booking itself (which is where the guest
 * moves or cancels it) and says so, rather than offering "Join the call" for a
 * meeting that happens in a room.
 */
function meetFields(mail: Pick<BookingMail, "meetUrl" | "reference" | "where">) {
  const display = mail.meetUrl.replace(/^https?:\/\//, "");
  const joinable = Boolean(mail.meetUrl);
  return {
    meet_url: joinable ? mail.meetUrl : `${siteUrl()}/booking/${mail.reference}`,
    meet_url_display: mail.where || display || "Link to follow",
    where_cta: joinable ? "Join the call" : "View your booking",
  };
}

/** "New booking", the host's copy. Suppressed when the host turned it off. */
export async function sendBookingNewToHost(
  mail: BookingMail,
  prefs: Pick<Profile, "notify_new_booking"> | null,
): Promise<SendResult> {
  // Default to sending: a preference we could not read is not a preference to
  // stay silent.
  if (prefs && prefs.notify_new_booking === false) return { sent: false };

  return deliver({
    to: mail.hostEmail,
    subject: `New booking: ${mail.guestName}: ${mail.meetingName}`,
    idempotencyKey: `booking-new-host:${mail.bookingId}`,
    invite: inviteAttachment(mail, "host", "REQUEST"),
    html: render("booking-new-host", {
      ...chrome(),
      calendar_note: calendarNote(mail, "host", "new"),
      ...bookingUrls(mail.reference),
      ...meetFields(mail),
      guest_name: mail.guestName,
      guest_first: firstName(mail.guestName),
      guest_email: mail.guestEmail,
      guest_note: mail.guestNote || "No note left.",
      meeting_name: mail.meetingName,
      start_long: mail.startLong,
      start_short: mail.startShort,
      timezone: mail.hostTimezoneLabel,
    }),
  });
}

/* ── guest mail ─────────────────────────────────────────────────────────────
   No preference parameter anywhere below: a guest confirmation is not a
   subscription and can never be switched off by anyone's settings. */

/*
 * GUEST KEYS NAME THE RECIPIENT. One booking can have several guests: the
 * invitees of a meeting the host scheduled, and the people a guest adds under
 * "Add guests". Each of them gets this same email, addressed to them, with the
 * same bookingId. A key that named only the booking made every send after the
 * first a reuse of that key with a different payload, which Resend refuses, so
 * only the first person on the list was ever told. The host keys stay as they
 * are: a booking has exactly one host.
 */
export async function sendBookingNewToGuest(mail: BookingMail): Promise<SendResult> {
  return deliver({
    to: mail.guestEmail,
    subject: `You're booked with ${mail.hostName}: ${mail.startShort}`,
    idempotencyKey: `booking-new-guest:${mail.bookingId}:${mail.guestEmail.toLowerCase()}`,
    invite: inviteAttachment(mail, "guest", "REQUEST"),
    html: render("booking-new-guest", {
      ...chrome(),
      calendar_note: calendarNote(mail, "guest", "new"),
      ...bookingUrls(mail.reference),
      ...meetFields(mail),
      guest_first: firstName(mail.guestName),
      host_name: mail.hostName,
      meeting_name: mail.meetingName,
      start_long: mail.startLong,
      start_short: mail.startShort,
      guest_timezone: mail.guestTimezoneLabel,
      duration: mail.durationLabel,
    }),
  });
}

export type CancellationMail = BookingMail & {
  cancelledByName: string;
  cancelledAtLong: string;
  reason: string;
};

export async function sendCancellationToHost(
  mail: CancellationMail,
  prefs: Pick<Profile, "notify_booking_cancelled"> | null,
): Promise<SendResult> {
  if (prefs && prefs.notify_booking_cancelled === false) return { sent: false };

  return deliver({
    to: mail.hostEmail,
    subject: `Cancelled: ${mail.meetingName} on ${mail.startShort}`,
    idempotencyKey: `booking-cancelled-host:${mail.bookingId}`,
    invite: inviteAttachment(mail, "host", "CANCEL"),
    html: render("booking-cancelled", {
      ...chrome(),
      calendar_note: calendarNote(mail, "host", "cancelled"),
      bookings_url: `${siteUrl()}/bookings`,
      meeting_name: mail.meetingName,
      other_party: mail.guestName,
      cancelled_by: mail.cancelledByName,
      old_start_long: mail.startLong,
      old_start_short: mail.startShort,
      cancelled_at: mail.cancelledAtLong,
      cancel_reason: mail.reason || "No reason given.",
    }),
  });
}

export async function sendCancellationToGuest(mail: CancellationMail): Promise<SendResult> {
  return deliver({
    to: mail.guestEmail,
    subject: `Cancelled: ${mail.meetingName} on ${mail.startShort}`,
    // Names the recipient, for the reason given above sendBookingNewToGuest.
    idempotencyKey: `booking-cancelled-guest:${mail.bookingId}:${mail.guestEmail.toLowerCase()}`,
    invite: inviteAttachment(mail, "guest", "CANCEL"),
    html: render("booking-cancelled", {
      ...chrome(),
      calendar_note: calendarNote(mail, "guest", "cancelled"),
      bookings_url: `${siteUrl()}/${mail.hostName}`,
      meeting_name: mail.meetingName,
      other_party: mail.hostName,
      cancelled_by: mail.cancelledByName,
      old_start_long: mail.startLong,
      old_start_short: mail.startShort,
      cancelled_at: mail.cancelledAtLong,
      cancel_reason: mail.reason || "No reason given.",
    }),
  });
}

/**
 * Sent when a booking moves, from either side.
 *
 * The idempotency key carries the new start time, not just the booking id: a
 * booking can be moved more than once, and a key that named only the booking
 * would make every move after the first a duplicate of the first, silently
 * dropped by Resend, with the guest left holding the old time.
 */
export async function sendRescheduled(
  mail: BookingMail & { oldStartLong: string; changedByName: string },
  to: "host" | "guest",
  prefs: Pick<Profile, "notify_booking_changed"> | null,
): Promise<SendResult> {
  if (to === "host" && prefs && prefs.notify_booking_changed === false) return { sent: false };

  return deliver({
    to: to === "host" ? mail.hostEmail : mail.guestEmail,
    subject: `Moved: ${mail.meetingName} is now ${mail.startShort}`,
    /* A guest key also names the recipient, for the reason given above
       sendBookingNewToGuest: every invitee is sent this with the same id. */
    /* The new start as an ISO instant, never the formatted line: that one
       carries an en dash ("10:00 – 11:00"), an idempotency key travels as an
       HTTP header, and a header cannot hold it, so every move's email failed
       before it was sent. */
    idempotencyKey:
      to === "host"
        ? `booking-changed-host:${mail.bookingId}:${mail.startsAt.toISOString()}`
        : `booking-changed-guest:${mail.bookingId}:${mail.startsAt.toISOString()}:${mail.guestEmail.toLowerCase()}`,
    // Same UID, higher SEQUENCE: the calendar moves the meeting it already has.
    invite: inviteAttachment(mail, to, "REQUEST"),
    html: render("booking-changed", {
      ...chrome(),
      calendar_note: calendarNote(mail, to, "moved"),
      ...bookingUrls(mail.reference),
      ...meetFields(mail),
      meeting_name: mail.meetingName,
      other_party: to === "host" ? mail.guestName : mail.hostName,
      changed_by: mail.changedByName,
      old_start_long: mail.oldStartLong,
      start_long: mail.startLong,
      start_short: mail.startShort,
      timezone: to === "host" ? mail.hostTimezoneLabel : mail.guestTimezoneLabel,
    }),
  });
}
