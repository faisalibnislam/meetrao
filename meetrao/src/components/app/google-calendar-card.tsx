"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { GoogleG } from "@/components/ui/logo";
import { Callout } from "@/components/ui/panels";
import { useToast } from "@/components/ui/toast";
import { disconnectGoogleCalendar } from "@/lib/actions/settings";

/* ─────────────────────────────────────────────────────────────────────────────
   Google Calendar, the main way to connect a calendar.

   Shown only when Convex says connecting is available to this host (the
   allow-list, or a connection they already have): `google.available`. The
   calendar feed and the saved video link stay beside it as the alternative,
   for Outlook and iCloud, or for anyone who would rather not connect Google.
   Used by Settings and onboarding, so both say the same thing.

   What the permission covers is written out here, before the click, because
   Google's own consent screen names the scope and not what it is used for.
   Keep it true: /help and /privacy make the same claims.
   ───────────────────────────────────────────────────────────────────────────── */

export type GoogleView = {
  available: boolean;
  connected: boolean;
  accountEmail: string | null;
  needsReconnect: boolean;
};

const USES: string[] = [
  "When you are busy (free/busy only, never what your events are), so guests are offered only free times.",
  "One event on your calendar for each booking, with a Google Meet link, and your guest invited to it. Moves and cancellations update or remove that event.",
  "Whether your guest accepted or declined the invitation to an event Meetrao created, so you hear if they decline.",
];

export function GoogleCalendarCard({
  google,
  returnTo,
  failure,
}: {
  google: GoogleView;
  /** Where the consent flow comes back to. */
  returnTo: string;
  failure: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const connectHref = `/api/google/connect?next=${encodeURIComponent(returnTo)}`;

  return (
    <div className="flex flex-col gap-[12px]">
      {failure ? (
        <Callout tone="red" title="Couldn't connect to Google">
          {failure}
        </Callout>
      ) : null}

      <div className="flex flex-wrap items-center gap-[13px]">
        <GoogleG size={17} />
        <div className="flex min-w-[150px] flex-1 flex-col gap-[2px]">
          <span className="text-[13.5px] font-semibold text-ink">Google Calendar</span>
          <span className="text-[12.5px] text-ink-3">
            {google.connected
              ? google.needsReconnect
                ? "Needs reconnecting"
                : google.accountEmail
                  ? `Connected as ${google.accountEmail}`
                  : "Connected"
              : "Not connected"}
          </span>
        </div>

        {google.connected && !google.needsReconnect ? (
          <Button
            variant="secondary"
            size={30}
            busy={pending}
            onClick={() =>
              start(async () => {
                const r = await disconnectGoogleCalendar();
                toast(
                  r.error
                    ? { tone: "bad", title: "Could not disconnect", text: r.error }
                    : {
                        tone: "warn",
                        title: "Google Calendar disconnected",
                        text: "Access is revoked at Google. Your calendar feed and video link, if set, still apply.",
                      },
                );
                router.refresh();
              })
            }
          >
            Disconnect
          </Button>
        ) : (
          <ButtonLink variant="accent" size={30} href={connectHref}>
            <GoogleG size={13} />
            {google.needsReconnect ? "Reconnect" : "Connect Google Calendar"}
          </ButtonLink>
        )}
      </div>

      <div className="flex flex-col gap-[7px]">
        <span className="flex items-center gap-[8px] text-[12.5px] font-semibold text-ink">
          <Icon name="eye" size={12} className="flex-none text-accent-ink" />
          What Meetrao uses it for
        </span>
        <ul className="m-0 flex list-none flex-col gap-[6px] p-0 pl-[20px]">
          {USES.map((text) => (
            <li key={text} className="flex items-start gap-[9px]">
              <span aria-hidden="true" className="mt-[7px] h-[4px] w-[4px] flex-none rounded-full bg-accent" />
              <span className="text-[12.5px] leading-[1.5] text-pretty text-ink-2">{text}</span>
            </li>
          ))}
        </ul>
        <span className="text-[12px] leading-[1.55] text-ink-3">
          Meetrao asks only to manage events on calendars you own and to see free/busy times. It never reads your
          other events&rsquo; titles, guests or descriptions, and disconnecting revokes the access at Google.{" "}
          <Link href="/privacy#p-google">Google user data in our Privacy Policy</Link>.
        </span>
      </div>
    </div>
  );
}
