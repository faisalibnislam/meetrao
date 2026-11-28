import { describe, expect, it, vi, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { POSTAL_ADDRESS } from "@/lib/contact";

/* Renders every template in src/emails through the real senders, with the
   Resend SDK's network call intercepted. Catches an unfilled {{field}}, which
   render() throws on, the difference between an email and no email.

   The two emails Convex Auth sends are NOT here; they live in
   convex/lib/emails.ts and are covered by convex-templates.test.ts. */

const sent: {
  to: string;
  subject: string;
  html: string;
  headers?: unknown;
  attachments?: { filename: string; content: string | { data: number[] }; content_type?: string; contentType?: string }[];
}[] = [];
const keys: (string | null)[] = [];

beforeAll(() => {
  // Dummies, deliberately. The point is to render the templates, not to reach
  // Resend. The SDK's fetch is intercepted below and never leaves the process.
  for (const [k, v] of Object.entries({
    NEXT_PUBLIC_CONVEX_URL: "https://example-deployment.convex.cloud",
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    RESEND_API_KEY: "re_test_00000000",
    EMAIL_FROM: "Meetrao <hello@meetrao.com>",
    EMAIL_POSTAL_ADDRESS: POSTAL_ADDRESS,
    NEXT_PUBLIC_SITE_URL: "https://meetrao.vercel.app",
  })) {
    vi.stubEnv(k, v);
  }

  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    keys.push(new Headers(init.headers).get("Idempotency-Key"));
    sent.push(body);
    return new Response(JSON.stringify({ id: "test-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
});

const profile = {
  id: "11111111-1111-1111-1111-111111111111",
  username: "faisal",
  full_name: "Faisal Islam",
  email: "host@example.invalid",
  notify_new_booking: true,
  notify_booking_cancelled: true,
  notify_booking_changed: true,
} as never;

const mail = {
  bookingId: "22222222-2222-2222-2222-222222222222",
  reference: "MR-7K2P-4QX9",
  meetingName: "30 Minute Consultation",
  guestName: "Amina Chowdhury",
  guestEmail: "guest@example.invalid",
  guestNote: "Happy to discuss scope & budget <script>",
  hostName: "Faisal Islam",
  hostEmail: "host@example.invalid",
  startLong: "Wednesday, 16 September 2026 · 10:00 – 10:30",
  startShort: "16 Sep",
  hostTimezoneLabel: "America/New_York (GMT-4)",
  guestTimezoneLabel: "Europe/London (GMT+1)",
  durationLabel: "30 minutes",
  where: "meet.google.com/abc-defg-hij",
  meetUrl: "https://meet.google.com/abc-defg-hij",
  startsAt: new Date("2026-09-16T14:00:00Z"),
  endsAt: new Date("2026-09-16T14:30:00Z"),
  sequence: 0,
};

const cancellation = { ...mail, cancelledByName: "Amina Chowdhury", cancelledAtLong: "8 September 2026 at 14:20", reason: "" };
const moved = { ...mail, sequence: 1, oldStartLong: "Tuesday, 15 September 2026 at 09:00", changedByName: "Faisal Islam" };

describe("every transactional email renders", () => {
  it("renders every one with no unfilled fields", async () => {
    const m = await import("./send");
    const results = [
      ["welcome", await m.sendWelcome(profile)],
      ["booking-new-host", await m.sendBookingNewToHost(mail, profile)],
      ["booking-new-guest", await m.sendBookingNewToGuest(mail)],
      ["booking-cancelled-host", await m.sendCancellationToHost(cancellation, profile)],
      ["booking-cancelled-guest", await m.sendCancellationToGuest(cancellation)],
      ["booking-changed-host", await m.sendRescheduled(moved, "host", profile)],
      ["booking-changed-guest", await m.sendRescheduled(moved, "guest", null)],
    ] as const;

    for (const [name, r] of results) {
      expect(r.error, `${name} failed: ${r.error}`).toBeUndefined();
      expect(r.sent, `${name} was not sent`).toBe(true);
    }
    expect(sent).toHaveLength(7);

    for (const e of sent) {
      expect(e.html, `unfilled placeholder in "${e.subject}"`).not.toMatch(/\{\{/);
      expect(e.html.length).toBeGreaterThan(500);
    }
    console.log("\n" + sent.map((e) => `  ${e.to.padEnd(22)} ${e.subject}`).join("\n"));
  });

  it("prints the postal address in every footer, which anti-spam law requires", () => {
    for (const e of sent) {
      expect(e.html, `no postal address in "${e.subject}"`).toContain(POSTAL_ADDRESS);
    }
  });

  it("carries an absolute PNG logo, since email clients render no SVG", () => {
    for (const e of sent) {
      expect(e.html, `no logo in "${e.subject}"`).toContain(
        'src="https://meetrao.vercel.app/brand/meetrao-email-logo.png"',
      );
      expect(e.html, `logo must not be an SVG in "${e.subject}"`).not.toMatch(/<img[^>]+\.svg/);
    }
  });

  it("escapes guest input rather than injecting it", () => {
    const withNote = sent.find((e) => e.html.includes("Happy to discuss"));
    expect(withNote).toBeDefined();
    expect(withNote!.html).toContain("&lt;script&gt;");
    expect(withNote!.html).toContain("&amp;");
    expect(withNote!.html).not.toContain("<script>");
  });

  it("attaches a calendar invitation to every booking email", () => {
    const decode = (c: string | { data: number[] }) =>
      typeof c === "string" ? Buffer.from(c, "base64").toString("utf8") : Buffer.from(c.data).toString("utf8");
    const bookingMail = sent.filter((e) => !e.subject.includes("Welcome"));
    expect(bookingMail).toHaveLength(6);
    for (const e of bookingMail) {
      const [a] = e.attachments ?? [];
      expect(a, `no invite on "${e.subject}"`).toBeDefined();
      const ics = decode(a.content);
      const cancelled = e.subject.startsWith("Cancelled");
      expect(ics).toContain(`METHOD:${cancelled ? "CANCEL" : "REQUEST"}`);
      expect(ics).toContain("UID:MR-7K2P-4QX9@meetrao.com");
      expect(ics).toContain("DTSTART:20260916T140000Z");
      expect(ics).toContain(`SEQUENCE:${cancelled ? 1 : e.subject.startsWith("Moved") ? 1 : 0}`);
      expect(String(a.content_type ?? a.contentType)).toContain("text/calendar");
    }
    expect(sent.find((e) => e.subject.includes("Welcome"))?.attachments ?? []).toHaveLength(0);
  });

  /* An idempotency key travels as an HTTP header, which holds Latin-1 only.
     The move email's key once carried the formatted time ("10:00 – 11:00"),
     and every move email failed before it left. */
  it("gives every email a header-safe idempotency key", () => {
    expect(keys).toHaveLength(7);
    for (const k of keys) {
      expect(k, "missing key").toBeTruthy();
      expect(k!, k!).toMatch(/^[\x20-\x7e]+$/);
    }
  });

  it("puts List-Unsubscribe on the welcome mail only", () => {
    const marketing = sent.filter((e) => JSON.stringify(e.headers ?? {}).includes("List-Unsubscribe"));
    expect(marketing).toHaveLength(1);
    expect(marketing[0].subject).toContain("Welcome");
  });
});

/* With Google Calendar connected, Google puts the booking on the host's
   calendar and sends the guest the invitation, its updates and its
   cancellation. Meetrao's own .ics would then put the meeting on calendars a
   second time, under another UID, so it is left off whoever Google already
   told. Every other case keeps its .ics. */
describe("the .ics is skipped where Google Calendar already sent the invite", () => {
  const byGoogle = { ...mail, google: { host: true, guests: true } };
  const seat = { ...mail, google: { host: true, guests: false } };

  it("leaves it off both sides when Google created, moved or removed the event", async () => {
    const m = await import("./send");
    expect(m.inviteAttachment(byGoogle, "host", "REQUEST")).toBeUndefined();
    expect(m.inviteAttachment(byGoogle, "guest", "REQUEST")).toBeUndefined();
    expect(m.inviteAttachment(byGoogle, "guest", "CANCEL")).toBeUndefined();
  });

  /* A seat joining a group's existing event is not added as an attendee, so
     Google never invites that guest: they still need Meetrao's. */
  it("keeps it for a guest Google did not invite", async () => {
    const m = await import("./send");
    expect(m.inviteAttachment(seat, "host", "REQUEST")).toBeUndefined();
    expect(m.inviteAttachment(seat, "guest", "REQUEST")?.ics).toContain("METHOD:REQUEST");
  });

  it("keeps it when Google did nothing (no connection, or Google refused)", async () => {
    const m = await import("./send");
    expect(m.inviteAttachment(mail, "host", "REQUEST")?.ics).toContain("UID:MR-7K2P-4QX9@meetrao.com");
    expect(m.inviteAttachment(mail, "guest", "CANCEL")?.ics).toContain("METHOD:CANCEL");
  });

  it("sends the email itself either way, saying where the calendar entry comes from", async () => {
    const m = await import("./send");
    sent.length = 0;
    await m.sendBookingNewToGuest(byGoogle);
    await m.sendBookingNewToHost(byGoogle, profile);
    await m.sendRescheduled({ ...moved, google: { host: true, guests: true } }, "guest", null);
    await m.sendCancellationToGuest({ ...cancellation, google: { host: true, guests: true } });
    expect(sent).toHaveLength(4);
    for (const e of sent) {
      expect(e.attachments ?? [], `an .ics on "${e.subject}" duplicates Google's invite`).toHaveLength(0);
      expect(e.html).toContain("Google Calendar");
      expect(e.html).not.toMatch(/\{\{/);
    }
    expect(m.calendarNote(mail, "guest", "new")).toContain("attached");
    expect(m.calendarNote(byGoogle, "guest", "new")).toContain("Google Calendar is sending you the invitation");
  });

  it("is decided for every sender, not just some", () => {
    const src = readFileSync(path.join(process.cwd(), "src", "lib", "email", "send.ts"), "utf8");
    expect(src.match(/invite: inviteAttachment\(/g) ?? []).toHaveLength(5);
    expect(src).not.toMatch(/invite: \{ method:/);
  });

  it("routes every booking path's Google outcome into the mail", () => {
    const r = (p: string) => readFileSync(path.join(process.cwd(), "src", p), "utf8");
    expect(r("app/api/bookings/route.ts").match(/^\s+google,$/gm) ?? []).toHaveLength(2);
    expect(r("app/api/bookings/reschedule/route.ts")).toContain("google };");
    expect(r("lib/actions/guest-cancel.ts")).toContain("cancellationMail(booking, host, \"guest\"), google }");
    expect(r("lib/booking/host-changes.ts")).toContain("otherGuests: invitees, google }");
    expect(r("lib/booking/host-changes.ts")).toContain("otherGuests: others, google }");
    expect(r("lib/actions/schedule.ts")).toMatch(/otherGuests: invitees,\s+google,/);
  });
});
