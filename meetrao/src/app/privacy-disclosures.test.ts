import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/* ─────────────────────────────────────────────────────────────────────────────
   The two disclosures Google's OAuth verification checks for by name.

   Both facts were already in this policy before the review, section 7 lists
   every processor, section 11 describes TLS, encryption at rest and the
   row-level security on the token table. The verification response still said
   the policy "does not state with whom you share, transfer, or disclose Google
   user data" and "does not specify any data protection mechanisms for
   sensitive data".

   That is not a contradiction, and the lesson is worth keeping: a reviewer
   works a checklist against the phrase "Google user data", and a disclosure
   written about "your data" in general does not answer it. The same facts had
   to be restated inside the Google section, in the reviewer's own vocabulary.

   Which makes this duplication load-bearing. It looks redundant, a future
   tidy-up would remove it, and removing it costs another verification round
   trip measured in weeks.
   ───────────────────────────────────────────────────────────────────────────── */

const PAGE = readFileSync(
  path.join(process.cwd(), "src", "app", "(marketing)", "privacy", "page.tsx"),
  "utf8",
);

/* Comments are stripped: an explanation of history is not a claim. */
function strip(text: string) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("the Google user data disclosures", () => {
  it("reads the policy at all", () => {
    // Guards the guard: a renamed file passes everything below by finding
    // nothing to check.
    expect(PAGE.length).toBeGreaterThan(5000);
    expect(PAGE).toContain("Google Limited Use");
  });

  it.each([
    ["p-google-scopes", "what each Google permission reaches and what Meetrao does with it"],
    ["p-google-share", "who receives Google user data"],
    ["p-google-protect", "how Google user data is protected"],
    ["p-google-keep", "how long Google user data is kept"],
    ["p-limited-use", "the Limited Use statement"],
  ])("keeps the %s section", (id, what) => {
    expect(PAGE, `the section on ${what} is gone`).toContain(`id="${id}"`);
  });

  it("is reachable from the contents rail, not only by scrolling", () => {
    for (const id of ["p-google-scopes", "p-google-share", "p-google-protect", "p-google-keep", "p-limited-use"]) {
      expect(PAGE).toMatch(new RegExp(`\\{ id: "${id}", label:`));
    }
  });

  /* The checklist phrase itself. Without it, a reviewer scanning for "Google
     user data" finds a policy that talks only about "your data". */
  it("uses the phrase a reviewer searches for, more than once", () => {
    const times = PAGE.split(/Google user data/gi).length - 1;
    expect(times, "the policy barely says 'Google user data'").toBeGreaterThanOrEqual(6);
  });

  it("names every recipient, and says what each one gets", () => {
    const block = PAGE.slice(PAGE.indexOf("GOOGLE_DATA_RECIPIENTS"), PAGE.indexOf("const PROCESSORS"));
    for (const name of ["Convex", "Vercel", "Resend", "Google"]) {
      expect(block, `${name} is not named as a recipient`).toContain(name);
    }
    // A name with no explanation beside it is not a disclosure.
    const entries = block.match(/\[\s*\n\s*"[^"]+",\s*\n\s*"[^"]+"/g) ?? [];
    expect(entries.length).toBeGreaterThanOrEqual(4);
  });

  /* Analytics must never appear on the recipient list. It is on the general
     processor list, receives no Google user data, and saying otherwise would
     be both false and a Limited Use problem. */
  it("never lists an analytics provider as receiving Google user data", () => {
    const block = PAGE.slice(PAGE.indexOf("GOOGLE_DATA_RECIPIENTS"), PAGE.indexOf("const PROCESSORS"));
    expect(block.toLowerCase()).not.toContain("analytics");
  });

  it("states the negative as well as the positive", () => {
    // "Who we share it with" is only half a disclosure without "and nobody
    // else, and never for these purposes".
    for (const phrase of ["Nobody else", "advertisers", "not sold", "machine-learning models"]) {
      expect(PAGE, `the sharing section does not rule out ${phrase}`).toContain(phrase);
    }
  });

  it("lists concrete protection mechanisms, not adjectives", () => {
    /* "row-level security" was here until the move off Postgres. The claim it
       stood for (a token no browser session can read) is now made by
       function-level authorization instead, so the phrase to pin is the one
       that is still true. Pinning the old one would have kept a false
       sentence in a legal document green. */
    for (const mechanism of ["Encrypted in transit", "Encrypted at rest", "internal database functions", "two-factor"]) {
      expect(PAGE, `${mechanism} is no longer stated`).toContain(mechanism);
    }
  });

  /* Google's last review asked for these by name, for the calendar tokens in
     particular: where they live, that the browser never sees them, and that
     they are revoked and deleted. */
  it("says where the calendar tokens live and how they end", () => {
    const protect = PAGE.slice(PAGE.indexOf('id="p-google-protect"'), PAGE.indexOf('id="p-google-keep"'));
    for (const phrase of ["stored only in our Convex database", "never sent to any browser", "revokes", "deletes the stored tokens"]) {
      expect(protect, `the protection section no longer says "${phrase}"`).toContain(phrase);
    }
  });

  it("links the Limited Use policy itself", () => {
    expect(PAGE).toContain("https://developers.google.com/terms/api-services-user-data-policy");
    expect(PAGE).toContain("including the Limited Use requirements");
  });

  it("names exactly the three calendar permissions, and says what each is for", () => {
    const scopes = PAGE.slice(PAGE.indexOf('id="p-google-scopes"'), PAGE.indexOf('id="p-google-share"'));
    for (const scope of ["calendar.events.owned", "calendar.freebusy", "userinfo.email"]) {
      expect(scopes, `${scope} is not explained`).toContain(`<strong>${scope}</strong>`);
    }
    // The broad scope Meetrao does not request must not be named as one it does.
    expect(strip(PAGE)).not.toMatch(/calendar\.events(?!\.owned)/);
    expect(strip(PAGE)).not.toContain("calendar.readonly");
  });

  it("dates the change", () => {
    expect(PAGE).toMatch(/const UPDATED = "\d{1,2} [A-Z][a-z]+ 20\d\d";/);
    expect(PAGE).toContain("<strong>What changed on {UPDATED}:</strong> Google Calendar is back");
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
   The calendar, said consistently.

   Two ways to connect one: Google Calendar (optional, allow-listed until
   Google approves the scopes) and a calendar feed the host pastes in. /privacy
   is written for a reviewer, /help for a host who is hesitating, and they are
   different lengths, but they cannot say different things about what Meetrao
   reads, writes and keeps.
   ───────────────────────────────────────────────────────────────────────────── */

describe("what Meetrao keeps from a calendar, said consistently", () => {
  const help = readFileSync(path.join(process.cwd(), "src", "app", "help", "page.tsx"), "utf8");
  const guide = readFileSync(
    path.join(process.cwd(), "src", "app", "(marketing)", "guides", "calendar-privacy", "page.tsx"),
    "utf8",
  );
  const terms = readFileSync(path.join(process.cwd(), "src", "app", "(marketing)", "terms", "page.tsx"), "utf8");

  it("reads every surface", () => {
    // Guards the guard: a renamed file passes every assertion below.
    expect(PAGE.length).toBeGreaterThan(5000);
    expect(help.length).toBeGreaterThan(5000);
    expect(guide.length).toBeGreaterThan(3000);
    expect(terms.length).toBeGreaterThan(3000);
  });

  it("describes the calendar feed in the policy, reachable from the rail", () => {
    expect(PAGE).toContain('id="p-calendar-feed"');
    expect(PAGE).toMatch(/\{ id: "p-calendar-feed", label:/);
    // What the host gives, how it is stored, what is kept, how to remove it.
    for (const phrase of ["feed", ".ics", "masked", "busy periods", "Settings"]) {
      expect(PAGE, `the policy no longer mentions ${phrase}`).toContain(phrase);
    }
    expect(PAGE).toMatch(/titles,\s+descriptions,\s+attendees\s+and\s+locations/);
    expect(PAGE).toContain('id="p-google-calendar"');
  });

  it("says emailed invites carry the meeting details", () => {
    expect(PAGE).toContain('id="p-invites"');
    expect(PAGE).toMatch(/calendar invite/);
  });

  it("asks Google for the basic profile only", () => {
    for (const scope of ["openid", "email", "profile"]) {
      expect(PAGE).toContain(scope);
    }
  });

  /* Every surface that names a calendar scope names the narrow one. */
  it.each([
    ["policy", () => PAGE],
    ["help", () => help],
    ["terms", () => terms],
  ] as const)("%s never names the broad calendar.events scope as one Meetrao asks for", (_name, text) => {
    expect(strip(text())).not.toMatch(/calendar\.events(?!\.owned)/);
  });

  it("says Google reads back only the guest's answer, on the policy and the help page", () => {
    expect(PAGE).toMatch(/accepted or declined/);
    expect(help).toMatch(/whether your guest accepted/);
  });

  it("says a feed never writes, and Google writes only the booking's own events", () => {
    expect(PAGE).toMatch(/Meetrao never writes to your calendar through it/);
    expect(PAGE).toMatch(/only the events for your\s+bookings/);
    expect(PAGE).toMatch(/never lists, searches or reads your other\s+events/);
    expect(help).toMatch(/never lists,\s+searches or reads your other events/);
  });

  it("explains disconnecting, and revoking at Google", () => {
    for (const [name, text] of [["policy", PAGE], ["help", help]] as const) {
      expect(text, name).toMatch(/revokes Meetrao&rsquo;s\s+access at Google/);
    }
    expect(PAGE).toContain("https://myaccount.google.com/permissions");
  });

  it("keeps the help centre's feed, video and invite sections reachable from its contents", () => {
    expect(help).toMatch(/\{ id: "google-calendar", icon: "calendar", label: "Google Calendar" \}/);
    expect(help).toMatch(/\{ id: "calendar", icon: "calendar", label: "Your calendar feed" \}/);
    for (const id of ["google-calendar", "calendar", "video", "invites"]) {
      expect(help).toContain(`id="${id}"`);
    }
  });

  it("walks through finding the feed in each provider", () => {
    for (const phrase of ["Secret address in iCal format", "Publish a calendar", "ICS link", "Public Calendar"]) {
      expect(help, `the help centre no longer explains "${phrase}"`).toContain(phrase);
    }
  });
});

/* Google Calendar is allow-listed until Google approves the scopes, and
   Google asked that unverified scopes not be shown to production traffic, so
   no marketing page may promise it yet. The calendar-privacy guide is left out
   on purpose: it explains the scopes as a general fact about Google's API. */
describe("marketing makes no Google Calendar promise while it is allow-listed", () => {
  const files = [
    ["lib/pricing.ts"],
    ["lib/comparisons.ts"],
    ["lib/faq.ts"],
    ["lib/seo.ts"],
    ["lib/audiences.ts"],
    ["components/marketing/pricing-band.tsx"],
    ["components/marketing/use-cases.tsx"],
    ["components/marketing/walkthrough.tsx"],
  ].map(([f]) => [f, strip(readFileSync(path.join(process.cwd(), "src", f), "utf8"))] as const);

  it.each(files)("%s promises no calendar.events, no Meet link per booking, no 'both calendars' event", (_f, text) => {
    expect(text).not.toContain("calendar.events");
    expect(text).not.toMatch(/Google Meet link (on|created on) every/i);
    expect(text).not.toMatch(/Connect (your )?Google Calendar/i);
  });
});
