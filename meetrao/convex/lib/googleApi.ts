/* ─────────────────────────────────────────────────────────────────────────────
   Google, from inside Convex.

   The refresh token lives in `calendar_connections` and is USED here, never
   returned to the application. Every Google call Meetrao makes is in this
   file, so this is also the place to check what the grant is used for.

   SCOPES (2026-11-29). Exactly these, and nothing wider:

     · calendar.events.owned   create, move, delete and read back the events
                               Meetrao makes on the host's primary calendar
                               (a calendar the host owns). Covers events.insert
                               with conferenceData (the Meet link) and
                               sendUpdates, events.patch, events.delete and
                               events.get.
     · calendar.freebusy       freeBusy.query: when the host is busy, never
                               what the events are.
     · userinfo.email          which Google account was connected, shown in
                               Settings.

   NOT calendar.events: that one reaches every calendar the host can edit,
   including other people's, and is more than a booking needs.

   Convex functions cannot import from src/, so the app reads the scope list
   from here rather than keeping its own copy.
   ───────────────────────────────────────────────────────────────────────────── */

export const CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events.owned",
  "https://www.googleapis.com/auth/calendar.freebusy",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;

const EVENTS_OWNED = "https://www.googleapis.com/auth/calendar.events.owned";
/** Granted before 2026-11-29. Still accepted, so those hosts need not reconnect. */
const EVENTS_LEGACY = "https://www.googleapis.com/auth/calendar.events";
const FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";

/** The consent screen, with exactly CALENDAR_SCOPES. */
export function consentUrl(redirectUri: string, state: string): string {
  const { clientId } = credentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: CALENDAR_SCOPES.join(" "),
    // offline + consent so a refresh token comes back every time, including on
    // a reconnect where Google would otherwise omit it.
    access_type: "offline",
    prompt: "consent",
    /* No include_granted_scopes: incremental auth would fold in whatever else
       the account once granted this client (Sign in with Google's profile
       scope), and the stored grant should be exactly the three above. */
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export type GoogleTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAtMs: number;
  scopes: string[];
};

/** The connection is dead and only a reconnect will fix it. */
export class GoogleAuthError extends Error {}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

function credentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Google credentials are not configured on this deployment.");
  return { clientId, clientSecret };
}

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  return (await response.json()) as TokenResponse;
}

export async function exchangeCode(code: string, redirectUri: string): Promise<GoogleTokens> {
  const { clientId, clientSecret } = credentials();
  const json = await tokenRequest(
    new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  );
  if (!json.access_token) {
    throw new Error(json.error_description ?? json.error ?? "Google did not return an access token.");
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresAtMs: Date.now() + (json.expires_in ?? 3600) * 1000,
    scopes: (json.scope ?? "").split(" ").filter(Boolean),
  };
}

export async function refreshAccessToken(refreshToken: string): Promise<GoogleTokens> {
  const { clientId, clientSecret } = credentials();
  const json = await tokenRequest(
    new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
    }),
  );
  if (!json.access_token) {
    // A revoked or expired refresh token is unrecoverable: the host has to
    // reconnect, and the caller marks the connection accordingly.
    throw new GoogleAuthError(json.error_description ?? json.error ?? "Google refused to refresh the token.");
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? refreshToken,
    expiresAtMs: Date.now() + (json.expires_in ?? 3600) * 1000,
    scopes: (json.scope ?? "").split(" ").filter(Boolean),
  };
}

/**
 * Never throws, and never waits long. The caller is in the middle of
 * disconnecting a calendar or deleting an account, and neither of those may
 * fail (or hang) because Google is having a bad afternoon.
 */
export async function revokeToken(token: string): Promise<"revoked" | "already-invalid" | "failed"> {
  if (!token) return "already-invalid";
  try {
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(5_000),
    });
    if (response.ok) return "revoked";
    // 400 invalid_token: already revoked, or expired. The grant is gone either
    // way, which is the outcome we were asking for, not a failure.
    if (response.status === 400) return "already-invalid";
    return "failed";
  } catch {
    return "failed";
  }
}

export async function fetchAccountEmail(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { email?: string };
    return json.email ?? null;
  } catch {
    return null;
  }
}

/**
 * Write access to events on calendars the host owns. Google lets a user tick
 * only some of the consent boxes, and without this the guest cannot be
 * invited, which is the point of connecting. A grant made before 2026-11-29
 * holds the broader calendar.events, which also covers it.
 */
export function hasCalendarWrite(scopes: string[]): boolean {
  return scopes.includes(EVENTS_OWNED) || scopes.includes(EVENTS_LEGACY);
}

/** Busy times. Without it conflicts cannot be checked through Google. */
export function hasFreeBusy(scopes: string[]): boolean {
  return scopes.includes(FREEBUSY);
}

/* ── Calendar ──────────────────────────────────────────────────────────────── */

export type Interval = { start: number; end: number };

export async function freeBusy(
  accessToken: string,
  calendarId: string,
  fromMs: number,
  toMs: number,
): Promise<Interval[]> {
  const response = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      timeMin: new Date(fromMs).toISOString(),
      timeMax: new Date(toMs).toISOString(),
      items: [{ id: calendarId }],
    }),
  });
  if (!response.ok) throw new Error(`freeBusy failed: ${response.status}`);

  const json = (await response.json()) as {
    calendars?: Record<string, { busy?: { start: string; end: string }[] }>;
  };
  const busy = json.calendars?.[calendarId]?.busy ?? [];
  return busy.map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }));
}

export type CreatedEvent = { eventId: string; meetUrl: string | null; htmlLink: string | null };

export async function createEvent(
  accessToken: string,
  calendarId: string,
  event: {
    summary: string;
    description: string;
    startMs: number;
    endMs: number;
    timeZone: string;
    attendees: { email: string; name: string }[];
    /** Ask Google for a Meet link. False for a phone call or an address. */
    conference?: boolean;
    /** Google's own "location" field, the address, the number, the note. */
    location?: string;
  },
): Promise<CreatedEvent> {
  const requestId = crypto.randomUUID();
  const wantsConference = event.conference !== false;
  const url =
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events` +
    `?conferenceDataVersion=1&sendUpdates=all`;

  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: event.summary,
      description: event.description,
      start: { dateTime: new Date(event.startMs).toISOString(), timeZone: event.timeZone },
      end: { dateTime: new Date(event.endMs).toISOString(), timeZone: event.timeZone },
      attendees: event.attendees.map((a) => ({ email: a.email, displayName: a.name || undefined })),
      ...(event.location ? { location: event.location } : {}),
      ...(wantsConference
        ? { conferenceData: { createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } } }
        : {}),
    }),
  });

  if (!response.ok) throw new Error(`createEvent failed: ${response.status}`);
  const json = (await response.json()) as {
    id: string;
    hangoutLink?: string;
    htmlLink?: string;
    conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  };
  const meet =
    json.hangoutLink ??
    json.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri ??
    null;
  return { eventId: json.id, meetUrl: meet, htmlLink: json.htmlLink ?? null };
}

/**
 * Moves an existing event, keeping everything else about it.
 *
 * PATCH rather than delete-and-recreate, because recreating mints a new Meet
 * link: the old one is already in the guest's calendar entry and in the
 * confirmation email, and booking-changed.html promises it still works. A
 * missing event (404/410) is reported rather than recreated here. The caller
 * knows whether recreating is the right answer.
 */
export async function patchEventTime(
  accessToken: string,
  calendarId: string,
  eventId: string,
  when: { startMs: number; endMs: number; timeZone: string },
): Promise<{ outcome: "patched"; attendees: string[] } | { outcome: "missing" | "failed" }> {
  /* `fields` keeps the response to the attendee list: all the caller needs is
     whether the guest is on the event (Google then told them of the move). */
  const url =
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}` +
    `/events/${encodeURIComponent(eventId)}?sendUpdates=all&fields=attendees(email)`;
  try {
    const response = await fetch(url, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        start: { dateTime: new Date(when.startMs).toISOString(), timeZone: when.timeZone },
        end: { dateTime: new Date(when.endMs).toISOString(), timeZone: when.timeZone },
      }),
    });
    if (response.ok) {
      const json = (await response.json().catch(() => ({}))) as { attendees?: { email?: string }[] };
      return {
        outcome: "patched",
        attendees: (json.attendees ?? []).map((a) => (a.email ?? "").toLowerCase()).filter(Boolean),
      };
    }
    if (response.status === 404 || response.status === 410) return { outcome: "missing" };
    return { outcome: "failed" };
  } catch {
    return { outcome: "failed" };
  }
}

/**
 * Whether one named attendee has answered one named event.
 *
 * SCOPED TO AN EVENT MEETRAO CREATED. The caller passes an event id read from
 * a booking row, so this can only ever ask about an event this product wrote,
 * never a listing, never a search, never anything else in the host's calendar.
 * `fields` narrows the response to the attendee list, so even the title of the
 * event we made does not come back.
 *
 * "missing" means the event is gone from Google; null means it is there and
 * that address is not on it.
 */
export async function attendeeResponse(
  accessToken: string,
  calendarId: string,
  eventId: string,
  email: string,
): Promise<{ status: string | null } | "missing" | "failed"> {
  const url =
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}` +
    `/events/${encodeURIComponent(eventId)}?fields=attendees(email,responseStatus)`;
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (response.status === 404 || response.status === 410) return "missing";
    if (!response.ok) return "failed";
    const json = (await response.json()) as { attendees?: { email?: string; responseStatus?: string }[] };
    const wanted = email.trim().toLowerCase();
    const found = (json.attendees ?? []).find((a) => (a.email ?? "").toLowerCase() === wanted);
    return { status: found?.responseStatus ?? null };
  } catch {
    return "failed";
  }
}

/**
 * The attendee emails of one event Meetrao created, by its id. Read just
 * before a cancellation deletes it, to know who Google is about to tell.
 * `fields` keeps everything else about the event out of the response.
 */
export async function eventAttendees(
  accessToken: string,
  calendarId: string,
  eventId: string,
): Promise<string[] | "missing" | "failed"> {
  const url =
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}` +
    `/events/${encodeURIComponent(eventId)}?fields=attendees(email)`;
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (response.status === 404 || response.status === 410) return "missing";
    if (!response.ok) return "failed";
    const json = (await response.json()) as { attendees?: { email?: string }[] };
    return (json.attendees ?? []).map((a) => (a.email ?? "").toLowerCase()).filter(Boolean);
  } catch {
    return "failed";
  }
}

/** "Already gone" is success: the caller wanted the event not to exist. */
export async function deleteEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
): Promise<"deleted" | "already-deleted" | "failed"> {
  const url =
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}` +
    `/events/${encodeURIComponent(eventId)}?sendUpdates=all`;
  try {
    const response = await fetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } });
    if (response.ok || response.status === 404 || response.status === 410) {
      return response.ok ? "deleted" : "already-deleted";
    }
    return "failed";
  } catch {
    return "failed";
  }
}
