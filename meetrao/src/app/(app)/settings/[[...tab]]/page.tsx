import type { Metadata } from "next";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { AppScreen } from "@/components/app/app-screen";
import { SettingsNav } from "@/components/app/settings-nav";
import { MOVED_TABS, SETTINGS_TABS, defaultTab, tabsFor, type SettingsTab } from "@/lib/settings-tabs";
import { activeContext } from "@/lib/data/context";
import {
  AccountPanel,
  BookingPanel,
  CalendarPanel,
  NotificationsPanel,
  ProfilePanel,
} from "@/components/app/settings-panels";
import { signOut } from "@/lib/actions/auth";
import { requireOnboardedSession } from "@/lib/data/session";
import { feedStatus } from "@/lib/calendar/feed";
import { googleStatus } from "@/lib/google/connection";
import { GOOGLE_FAILURES } from "@/lib/google/failures";
import { timezoneLabel } from "@/lib/timezones";
import { TeamPanel } from "@/components/app/team-panel";
import { TeamPitch } from "@/components/app/team-pitch";
import { DeveloperPanel } from "@/components/app/developer-panel";
import { BillingPanel } from "@/components/app/billing-panel";
import { BrandingPanel } from "@/components/app/branding-panel";
import { CompaniesPanel } from "@/components/app/companies-panel";
import {
  billingPanelData,
  brandingPanelData,
  companiesPanelData,
  developerPanelData,
  isProNow,
  soloCompany,
  teamPanelData,
} from "@/lib/data/teams";
import { siteUrl } from "@/lib/env";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tab?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tab: segments } = await params;
  const query = await searchParams;
  const welcome = typeof query.welcome === "string" ? query.welcome : undefined;
  const calendar = typeof query.calendar === "string" ? query.calendar : undefined;

  /* A tab that has moved, sent to its new address with the query string
     intact. Before the session check on purpose: somebody signed out who
     follows /settings/billing?welcome=1 back from a Polar checkout should be
     asked to sign in on the right URL, not the old one. The query matters
     because ?welcome=1 is what tells the Plan tab a payment has just gone
     through. See MOVED_TABS in src/lib/settings-tabs.ts. */
  const moved = segments?.length === 1 ? MOVED_TABS[segments[0]] : undefined;
  if (moved) {
    const keep = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) keep.append(key, one);
    }
    const rest = keep.toString();
    permanentRedirect(`/settings/${moved}${rest ? `?${rest}` : ""}`);
  }

  const session = await requireOnboardedSession();

  /* Which panels exist depends on the workspace. In a company you are editing
     that company's brand, domain and people; in Personal you are editing your
     own profile, calendar and account. */
  const context = await activeContext();
  const tabs = tabsFor(context.companyId);

  const tab = (segments?.[0] ?? defaultTab(context.companyId)) as SettingsTab;
  if (segments && segments.length > 1) notFound();
  if (!SETTINGS_TABS.some((t) => t.key === tab)) notFound();

  /* A tab that exists but belongs to the other workspace sends you to that
     workspace's first panel rather than 404ing. Somebody following a bookmark
     to /settings/branding while in Personal has asked a reasonable question;
     the answer is just that branding lives in a company now. */
  if (!tabs.some((t) => t.key === tab)) redirect(`/settings/${defaultTab(context.companyId)}`);

  return (
    <AppScreen title="Settings">
      <div className="grid w-full max-w-[780px] grid-cols-[158px_minmax(0,1fr)] items-start gap-[34px] max-[820px]:flex max-[820px]:flex-col max-[820px]:gap-[18px]">
        <SettingsNav current={tab} tabs={tabs} />

        {/* Keyed by workspace so every panel starts again when it changes.
            The panels seed their fields from props once, and switching
            workspace keeps you on the same page, so without this the
            Branding screen showed Personal's colours inside a company and
            Save colour would have written them onto the company. */}
        <div key={context.companyId ?? "personal"} className="flex min-w-0 max-w-[560px] flex-col gap-[20px]">
          {tab === "plan" ? (
          <BillingPanel {...(await billingPanelData())} welcome={welcome === "1"} />
        ) : null}
        {tab === "branding" ? (
          <BrandingPanel
            {...(await brandingPanelData())}
            siteHost={new URL(siteUrl()).host}
          />
        ) : null}
        {tab === "companies" ? <CompaniesPanel {...(await companiesPanelData())} /> : null}
        {tab === "people" ? <CompaniesPanel {...(await companiesPanelData())} only={context.companyId} /> : null}
        {tab === "developer" ? <DeveloperPanel {...(await developerPanelData())} siteUrl={siteUrl()} /> : null}
        {/* A team link is answered by whoever of you is free, so it needs a
            second person to be anything at all. A company that can hold one
            cannot have one, and the useful thing to show is the reason. */}
        {tab === "team" ? (
          (await soloCompany(context.companyId)) ? (
            <TeamPitch />
          ) : (
            <TeamPanel {...(await teamPanelData(session.profile.id))} siteUrl={siteUrl()} />
          )
        ) : null}
        {tab === "profile" ? <ProfilePanel profile={session.profile} /> : null}

          {tab === "calendar" ? (
            <CalendarPanel
              {...(await calendarPanelData())}
              googleFailure={
                calendar && calendar !== "connected" ? (GOOGLE_FAILURES[calendar] ?? GOOGLE_FAILURES.failed) : null
              }
              videoLink={session.profile.video_link ?? null}
              timezoneLabel={timezoneLabel(session.profile.timezone)}
            />
          ) : null}

          {tab === "booking" ? <BookingPanel profile={session.profile} /> : null}
          {tab === "notifications" ? (
            <NotificationsPanel profile={session.profile} pro={await isProNow()} />
          ) : null}

          {tab === "account" ? (
            <AccountPanel profile={session.profile} verified={session.verified} onSignOut={signOut} />
          ) : null}
        </div>
      </div>
    </AppScreen>
  );
}

/* Google's state and the feed's at once: neither depends on the other. */
async function calendarPanelData() {
  const [google, feed] = await Promise.all([googleStatus(), feedStatus()]);
  return { google, feed };
}
