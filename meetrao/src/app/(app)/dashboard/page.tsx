import type { Metadata } from "next";
import Link from "next/link";
import { DashboardScreen } from "@/components/app/app-screen";
import { CompanyDashboard, CompanyDashboardHeader } from "@/components/app/company-dashboard";
import { DashboardHeader } from "@/components/app/dashboard-header";
import { DashboardRows } from "@/components/app/dashboard-rows";
import { CopyLinkControl } from "@/components/app/copy-link";
import { MetricCard } from "@/components/app/metric-card";
import { ButtonLink } from "@/components/ui/button";
import { Callout, EmptyState, SectionHeading } from "@/components/ui/panels";
import { formatTime } from "@/lib/booking/time";
import { listBookings } from "@/lib/data/bookings";
import { requireOnboardedSession } from "@/lib/data/session";
import { ownMeetings } from "@/lib/data/own";
import { activeContext } from "@/lib/data/context";
import { companyAnalytics } from "@/lib/data/company-analytics";
import { timezoneLabel } from "@/lib/timezones";
import { feedStatus } from "@/lib/calendar/feed";
import { googleReady, googleStatus } from "@/lib/google/connection";
import { GoogleG } from "@/components/ui/logo";
import { usesVideoLink } from "@/lib/locations";
import { convexServer } from "@/lib/convex/server";
import { api } from "@/convex/_generated/api";
import { bookingLink } from "@/lib/username";

export const metadata: Metadata = { title: "Dashboard" };

/* Two dashboards behind one address, chosen by the workspace in force.

   A company's dashboard is not this one with a filter on it: the question
   changes from "what am I doing today" to "what is this company doing, and
   who is doing it", and the second has no use for a copy-link control or a
   Google connection notice. */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const { profile } = await requireOnboardedSession();
  const context = await activeContext();
  const zone = profile.timezone;

  if (context.companyId) {
    const asked = Number((await searchParams).days);
    const days = asked === 7 || asked === 90 ? asked : 30;
    const data = await companyAnalytics(context.companyId, zone, days);
    return (
      <DashboardScreen header={<CompanyDashboardHeader name={data.companyName} days={data.days} />}>
        <CompanyDashboard data={data} timezone={zone} />
      </DashboardScreen>
    );
  }

  const convex = await convexServer();

  const [bookings, meetingRows, calendar, google, replyMinutes] = await Promise.all([
    // The dashboard shows what is next; it has never rendered a past booking.
    listBookings(profile.id, zone, { history: false }),
    ownMeetings(),
    feedStatus(),
    googleStatus(),
    convex.query(api.admin.avgReplyMinutes, { days: 30 }),
  ]);

  /* Personal only: the company dashboard returned above, so anything filed
     under a company is somebody else's screen. Without this the Copy link
     control handed out a company's links from the personal dashboard. */
  const meetings = meetingRows.filter((m) => !m.company_id);
  const active = meetings.filter((m) => m.is_active);

  const upcoming = bookings.filter((b) => !b.past && !b.cancelled);
  const today = upcoming.filter((b) => b.today);
  const later = upcoming.filter((b) => !b.today);

  const next = today[0] ?? later[0] ?? null;
  const nextStart = next ? new Date(next.startsAt) : null;
  const nextTime = nextStart ? formatTime(nextStart, zone) : null;

  // Avg. Reply time measures link-opened → booked. With nothing recorded yet
  // the card says so rather than showing an invented figure.
  const reply = typeof replyMinutes === "number" ? replyTime(replyMinutes) : null;

  const copyTargets = active.map((m) => ({
    id: m.id,
    name: m.name,
    link: bookingLink(profile.username, m.slug),
  }));

  return (
    <DashboardScreen
      header={
        <DashboardHeader
          firstName={(profile.full_name || profile.username).split(" ")[0]}
          timeZone={zone}
          initialNow={new Date().toISOString()}
        />
      }
      actions={
        <CopyLinkControl meetings={copyTargets} />
      }
    >
      <div className="flex flex-col gap-[24px]">
        {/* A video meeting with no link to send guests to cannot be booked:
            that comes first, it is the one that turns guests away. Google
            Calendar, when connected, makes a Meet link for each booking. */}
        {!profile.video_link && !googleReady(google) && active.some((m) => usesVideoLink(m.location ?? "google_meet")) ? (
          <Callout
            tone="red"
            align="center"
            action={
              <ButtonLink variant="amber" size={28} href="/settings/calendar">
                {google.available ? "Set up" : "Add link"}
              </ButtonLink>
            }
          >
            <strong className="font-semibold">
              {google.available ? "Connect Google Calendar or add your video link." : "Add your video link."}
            </strong>{" "}
            Your video call meetings can&rsquo;t be booked until Meetrao has a link to send guests.
          </Callout>
        ) : null}

        {google.connected && google.needsReconnect ? (
          <Callout
            tone="amber"
            align="center"
            action={
              <ButtonLink variant="amber" size={28} href="/api/google/connect?next=/dashboard">
                <GoogleG size={13} />
                Reconnect
              </ButtonLink>
            }
          >
            <strong className="font-semibold">Google Calendar needs reconnecting.</strong> Until it is, Meetrao
            can&rsquo;t check it for conflicts or add bookings to it.
          </Callout>
        ) : !googleReady(google) && (!calendar.connected || calendar.state === "unreachable") ? (
          <Callout
            tone="amber"
            align="center"
            action={
              google.available && !calendar.connected ? (
                <ButtonLink variant="amber" size={28} href="/api/google/connect?next=/dashboard">
                  <GoogleG size={13} />
                  Connect
                </ButtonLink>
              ) : (
                <ButtonLink variant="amber" size={28} href="/settings/calendar">
                  {calendar.connected ? "Fix" : "Add calendar"}
                </ButtonLink>
              )
            }
          >
            {calendar.connected ? (
              <>
                <strong className="font-semibold">Your calendar feed can&rsquo;t be read.</strong> Only Meetrao
                bookings are blocking times right now.
              </>
            ) : google.available ? (
              <>
                <strong className="font-semibold">Connect your calendar.</strong> Connect Google Calendar, or add
                a calendar feed in Settings, so guests can&rsquo;t book over your other events.
              </>
            ) : (
              <>
                <strong className="font-semibold">Add your calendar.</strong> Paste its private iCal address so
                guests can&rsquo;t book over your other events.
              </>
            )}
          </Callout>
        ) : googleReady(google) && calendar.connected && calendar.state === "unreachable" ? (
          <Callout
            tone="amber"
            align="center"
            action={
              <ButtonLink variant="amber" size={28} href="/settings/calendar">
                Fix
              </ButtonLink>
            }
          >
            <strong className="font-semibold">Your calendar feed can&rsquo;t be read.</strong> Google Calendar is
            still checked; events only on the feed are not blocking times right now.
          </Callout>
        ) : null}

        <div className="grid grid-cols-2 gap-[12px] min-[1040px]:grid-cols-4">
          <MetricCard
            icon="calendar"
            tone="accent"
            value={String(upcoming.length)}
            label="Upcoming"
            note={upcoming.length ? `Through ${(later.at(-1) ?? today.at(-1))?.dayLabel}` : "Nothing booked yet"}
            trend={today.length ? `${today.length} today` : undefined}
          />
          <MetricCard
            icon="clock"
            tone="slate"
            value={nextTime ? nextTime.replace(/\s?[AP]M$/, "") : "–"}
            label="Next meeting"
            note={next ? `with ${next.guest}` : "Free for the rest of today"}
            trend={nextTime ? (nextTime.match(/[AP]M$/)?.[0] ?? undefined) : undefined}
          />
          <MetricCard
            icon="list"
            tone="plain"
            value={String(active.length)}
            unit={`of ${meetings.length}`}
            label="Active meetings"
            note="Bookable from your link"
          />
          <MetricCard
            icon="bolt"
            tone="amber"
            value={reply?.value ?? "–"}
            unit={reply?.unit}
            label="Avg. reply time"
            note={reply ? "From link opened to booked" : "No booking-page views recorded yet"}
          />
        </div>

        {today.length ? (
          <section className="flex flex-col gap-[9px]">
            <SectionHeading title="Today" meta={today.length === 1 ? "1 meeting" : `${today.length} meetings`} />
            <DashboardRows rows={today} variant="today" timezoneLabel={timezoneLabel(profile.timezone)} />
          </section>
        ) : null}

        <section className="flex flex-col gap-[9px]">
          <SectionHeading
            title={today.length ? "Later this week" : "Upcoming"}
            right={
              <Link href="/bookings" className="text-[12.5px]">
                View all
              </Link>
            }
          />
          {later.length ? (
            <DashboardRows rows={later} variant="later" timezoneLabel={timezoneLabel(profile.timezone)} />
          ) : upcoming.length === 0 ? (
            /* What is empty is BOOKINGS, not meetings. It said "No upcoming
               meetings" beside a Create meeting button to somebody with two
               meetings already live, which sent them to make a third when
               what they needed was for someone to book the first two. */
            active.length > 0 ? (
              <EmptyState
                title="No upcoming bookings"
                text="Your links are live. Share one and bookings land here."
                action={<CopyLinkControl meetings={copyTargets} />}
              />
            ) : (
              <EmptyState
                title="No upcoming bookings"
                text="Nothing is bookable yet. Create a meeting and its link works straight away."
                action={
                  <ButtonLink variant="accent" size={30} href="/meetings/new" icon="plus">
                    Create meeting
                  </ButtonLink>
                }
              />
            )
          ) : null}
        </section>
      </div>
    </DashboardScreen>
  );
}

/**
 * A reply time in the unit a person would say it in.
 *
 * It was always hours to one decimal, so a booking made within a minute of
 * the page opening read "0.0 hrs", which looks like a broken card rather than
 * a very fast guest.
 */
function replyTime(minutes: number): { value: string; unit: string } {
  if (minutes < 1) return { value: "<1", unit: "min" };
  if (minutes < 60) return { value: String(Math.round(minutes)), unit: "min" };
  if (minutes < 48 * 60) return { value: (minutes / 60).toFixed(1), unit: "hrs" };
  return { value: String(Math.round(minutes / 1440)), unit: "days" };
}
