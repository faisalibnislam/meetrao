import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CALENDAR_SCOPES, consentUrl, hasCalendarWrite, hasFreeBusy } from "@/convex/lib/googleApi";
import { mayConnectGoogle } from "@/convex/lib/googleAccess";
import { mergeBusy } from "@/lib/calendar/busy";

/* ─────────────────────────────────────────────────────────────────────────────
   Google Calendar is back (2026-11-29), optional and allow-listed, beside the
   calendar feed and the saved video link. These pin what it may ask for, who
   may connect it, and what it changes about busy times and invites.
   ───────────────────────────────────────────────────────────────────────────── */

const root = process.cwd();
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(path.join(root, dir))) {
    const rel = path.join(dir, name);
    if (name === "_generated" || name === "node_modules") continue;
    if (statSync(path.join(root, rel)).isDirectory()) files(rel, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(rel);
  }
  return out;
}

afterEach(() => vi.unstubAllEnvs());

describe("the scopes", () => {
  it("are exactly calendar.events.owned, calendar.freebusy and userinfo.email", () => {
    expect([...CALENDAR_SCOPES].sort()).toEqual([
      "https://www.googleapis.com/auth/calendar.events.owned",
      "https://www.googleapis.com/auth/calendar.freebusy",
      "https://www.googleapis.com/auth/userinfo.email",
    ]);
  });

  it("are what the consent screen asks for, and nothing folded in", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret");
    const url = new URL(consentUrl("https://meetrao.com/api/google/callback", "nonce:/settings/calendar"));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")!.split(" ").sort()).toEqual([...CALENDAR_SCOPES].sort());
    expect(url.searchParams.get("redirect_uri")).toBe("https://meetrao.com/api/google/callback");
    // Incremental auth would merge in other grants this client holds.
    expect(url.searchParams.has("include_granted_scopes")).toBe(false);
    expect(url.searchParams.get("access_type")).toBe("offline");
  });

  it("have one home: no other file names a calendar scope", () => {
    for (const file of [...files("src"), ...files("convex")]) {
      if (file === path.join("convex", "lib", "googleApi.ts")) continue;
      expect(read(file), file).not.toMatch(/googleapis\.com\/auth\/calendar/);
    }
  });

  it("never request the broad calendar.events, which is accepted only from an older grant", () => {
    const api = read("convex/lib/googleApi.ts");
    const list = api.slice(api.indexOf("export const CALENDAR_SCOPES"), api.indexOf("] as const;"));
    expect(list).not.toMatch(/calendar\.events"/);
    expect(hasCalendarWrite(["https://www.googleapis.com/auth/calendar.events.owned"])).toBe(true);
    expect(hasCalendarWrite(["https://www.googleapis.com/auth/calendar.events"]), "a grant from before").toBe(true);
    expect(hasCalendarWrite(["https://www.googleapis.com/auth/calendar.freebusy"])).toBe(false);
    expect(hasFreeBusy(["https://www.googleapis.com/auth/calendar.freebusy"])).toBe(true);
    expect(hasFreeBusy(["https://www.googleapis.com/auth/calendar.events.owned"])).toBe(false);
  });

  /* Every Calendar API call the code makes, with the scope Google's reference
     lists for it (developers.google.com/workspace/calendar/api/v3/reference):
       freeBusy.query  calendar.freebusy
       events.insert   calendar.events.owned (conferenceData + sendUpdates)
       events.patch    calendar.events.owned
       events.get      calendar.events.owned
       events.delete   calendar.events.owned
     Nothing lists or searches events: events.list is not on that list, and a
     new call has to be added here, against its scope, on purpose. */
  it("call only the Calendar methods those scopes permit", () => {
    const api = read("convex/lib/googleApi.ts");
    const urls = [...api.matchAll(/`(https:\/\/www\.googleapis\.com\/calendar\/v3[^`]*)`/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      expect(
        u === "https://www.googleapis.com/calendar/v3/freeBusy" ||
          u.startsWith("https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}"),
        u,
      ).toBe(true);
    }
    expect(api).not.toMatch(/\/events\?/);
    expect(api).not.toMatch(/calendarList|\/settings|\/acl/);
    // Every event write goes to the host's own primary calendar.
    expect(read("convex/google.ts")).toContain('calendar_id: "primary"');
  });

  it("leave Sign in with Google asking only for the basic profile", () => {
    const auth = read("convex/auth.ts");
    expect(auth).toContain("@auth/core/providers/google");
    expect(auth).not.toMatch(/googleapis\.com\/auth\/calendar/);
  });
});

describe("the allow-list", () => {
  it("lets everyone connect only when GOOGLE_CALENDAR_PUBLIC is true", () => {
    expect(mayConnectGoogle("a@b.co", { public: "true" })).toBe(true);
    expect(mayConnectGoogle("a@b.co", { public: " TRUE " })).toBe(true);
    expect(mayConnectGoogle("a@b.co", { public: "1" })).toBe(false);
    expect(mayConnectGoogle("a@b.co", {})).toBe(false);
  });

  it("otherwise lets in the listed emails, case-insensitively", () => {
    const env = { allowlist: " Owner@Example.com , qa@example.com,," };
    expect(mayConnectGoogle("owner@example.com", env)).toBe(true);
    expect(mayConnectGoogle("QA@EXAMPLE.COM", env)).toBe(true);
    expect(mayConnectGoogle("someone@example.com", env)).toBe(false);
    expect(mayConnectGoogle("", env)).toBe(false);
    expect(mayConnectGoogle(null, { allowlist: "" })).toBe(false);
  });

  it("is enforced in Convex, at the start and at the token exchange", () => {
    const g = read("convex/google.ts");
    const body = (name: string) => g.slice(g.indexOf(`export const ${name}`), g.indexOf("\nexport ", g.indexOf(`export const ${name}`) + 10));
    expect(body("connectCaller")).toContain("mayConnectGoogle(profile.email)");
    // An existing connection keeps working (and may reconnect) regardless.
    expect(body("connectCaller")).toContain("Boolean(existing) || mayConnectGoogle(profile.email)");
    expect(body("beginConnect")).toContain('if (!caller.mayConnect) return { ok: false, reason: "not-available" };');
    expect(body("completeConnect")).toContain('if (!caller.mayConnect) return { ok: false, reason: "not-available" };');
    // The refusal comes before the code is exchanged.
    expect(body("completeConnect").indexOf("caller.mayConnect")).toBeLessThan(body("completeConnect").indexOf("exchangeCode("));
    expect(body("statusOwn")).toContain("available: Boolean(c) || mayConnectGoogle(profile.email)");
  });

  it("reads its switches from the Convex deployment, not the app", () => {
    const access = read("convex/lib/googleAccess.ts");
    expect(access).toContain("process.env.GOOGLE_CALENDAR_PUBLIC");
    expect(access).toContain("process.env.GOOGLE_CALENDAR_ALLOWLIST");
    for (const file of files("src")) expect(read(file), file).not.toMatch(/process\.env\.GOOGLE_CALENDAR_/);
  });

  it("leaves the consent URL to Convex: the connect route builds none of its own", () => {
    const route = read("src/app/api/google/connect/route.ts");
    expect(route).toContain("api.google.beginConnect");
    expect(route).not.toContain("accounts.google.com");
    expect(read("src/app/api/google/callback/route.ts")).toContain("api.google.completeConnect");
  });

  it("decides whether Settings and onboarding offer Google", () => {
    expect(read("src/components/app/settings-panels.tsx")).toContain("{google.available ? (");
    expect(read("src/components/onboarding/steps.tsx")).toContain("{google.available ? (");
  });
});

describe("the tokens never leave Convex", () => {
  const g = read("convex/google.ts");
  const exported = (kind: string) => [...g.matchAll(new RegExp(`export const (\\w+) = ${kind}\\(`, "g"))].map((m) => m[1]);

  it("public entry points are exactly these", () => {
    expect(exported("query").sort()).toEqual(["statusOwn"]);
    expect(exported("mutation")).toEqual([]);
    expect(exported("action").sort()).toEqual([
      "beginConnect",
      "busyForHost",
      "completeConnect",
      "createEventForBooking",
      "deleteEventForBooking",
      "disconnect",
      "disconnectFor",
      "updateEventForBooking",
    ]);
  });

  it("the status query returns no token", () => {
    const fn = g.slice(g.indexOf("export const statusOwn"), g.indexOf("export const revokeFor"));
    expect(fn).not.toMatch(/access_token|refresh_token/);
  });

  it("the busy lookup is server-only", () => {
    const fn = g.slice(g.indexOf("export const busyForHost"), g.indexOf("export const busyContext"));
    expect(fn).toContain("assertServerCall(a.secret)");
  });

  it("are revoked at Google when the account goes", () => {
    const admin = read("convex/admin.ts");
    expect(admin).toContain("internal.google.revokeFor, { userId: p.id }");
    expect(g.slice(g.indexOf("export const revokeFor"))).toContain("takeTokensForRevoke");
  });

  it("are never logged", () => {
    expect(g).not.toMatch(/console\.(log|error|warn|info)/);
    expect(read("convex/lib/googleApi.ts")).not.toMatch(/console\.(log|error|warn|info)/);
  });
});

describe("busy time from every source, merged", () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 1, h));
  const own = [{ start: at(9), end: at(10) }];
  const google = [{ start: at(11), end: at(12) }];
  const feed = [{ start: at(14), end: at(15) }];

  it("adds Google and the feed to Meetrao's own bookings", () => {
    const r = mergeBusy(own, [google, feed]);
    expect(r.busy).toEqual([...own, ...google, ...feed]);
    expect(r.calendarChecked).toBe(true);
  });

  it("counts the calendar as checked when at least one source answered", () => {
    expect(mergeBusy(own, [google, null])).toEqual({ busy: [...own, ...google], calendarChecked: true });
    expect(mergeBusy(own, [null, feed])).toEqual({ busy: [...own, ...feed], calendarChecked: true });
    // An empty answer is still an answer: the calendar was asked and is free.
    expect(mergeBusy(own, [[], null]).calendarChecked).toBe(true);
  });

  it("falls back to Meetrao's own bookings when no source answered", () => {
    expect(mergeBusy(own, [null, null])).toEqual({ busy: own, calendarChecked: false });
  });

  it("is what the booking page and team links use, with both sources asked", () => {
    const pub = read("src/lib/data/public-booking.ts");
    expect(pub).toContain("googleBusy(hostId, from, to).catch(() => null)");
    expect(pub).toContain("feedBusy(hostId, from, to).catch(() => null)");
    expect(pub).toContain("return mergeBusy(own, [google, feed]);");
    const team = read("src/lib/data/team-booking.ts");
    expect(team).toContain("return mergeBusy(own, [google, feed]).busy;");
  });
});

describe("a video call needs a link, and Google counts as one", () => {
  it("lets a host with a working Google connection book a video call with no saved link", () => {
    const b = read("convex/bookings.ts");
    const fn = b.slice(b.indexOf("const location = args.location"), b.indexOf("const now = Date.now();", b.indexOf("const location = args.location")));
    expect(fn).toContain('.query("calendar_connections")');
    expect(fn).toContain("if (!google || google.needs_reconnect) fail(NO_VIDEO_LINK");
  });

  it("keeps the saved link as the fallback when Google makes no Meet link", () => {
    expect(read("convex/google.ts")).toContain("meet_url: a.meetUrl ?? b.meet_url");
  });
});

/* The calendar feed stays, as the alternative. */
describe("the calendar feed address stays secret", () => {
  const FEED = read("convex/calendarFeed.ts");
  const exported = (kind: string) => [...FEED.matchAll(new RegExp(`export const (\\w+) = ${kind}\\(`, "g"))].map((m) => m[1]);

  it("returns busy times only to our own server", () => {
    const fn = FEED.slice(FEED.indexOf("export const busyForHost"), FEED.indexOf("export const statusOwn"));
    expect(fn).toContain("assertServerCall(a.secret)");
  });

  it("never hands the address to a client", () => {
    const status = FEED.slice(FEED.indexOf("export const statusOwn"), FEED.indexOf("export const saveOwn"));
    expect(status).toContain("hint: feed.url_hint");
    expect(status).not.toMatch(/feed\.url\b(?!_hint)/);
    expect(exported("query").sort()).toEqual(["statusOwn"]);
    expect(exported("mutation").sort()).toEqual(["removeOwn"]);
    expect(exported("action").sort()).toEqual(["busyForHost", "refreshOwn", "saveOwn"]);
  });

  it("never logs", () => {
    expect(FEED).not.toMatch(/console\.(log|error|warn|info)/);
  });

  it("is removed with the account", () => {
    expect(read("convex/admin.ts")).toMatch(/query\("calendar_feeds"\)[\s\S]{0,120}ctx\.db\.delete/);
  });

  it("the one-off revoke migration is gone", () => {
    expect(() => read("convex/revokeGoogleCalendar.ts")).toThrow();
  });
});
