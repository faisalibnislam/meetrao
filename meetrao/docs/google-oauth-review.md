# Google OAuth review pack

Google Cloud project `meetup-507707` ("Meetrao"), OAuth client "Meetrao" (Web application).
Prepared 2026-11-29 for the resubmission after Google's 2026-09-13 request for a new demo video and privacy
disclosures. Keep this file current if scopes or screens change.

## 0. Google Cloud state (2026-11-29)

- Data access: `calendar.events.owned` (sensitive), `calendar.freebusy`, `userinfo.email`, `userinfo.profile`
  (non-sensitive); justification (section 2) saved; demo video link still empty.
- OAuth client redirect URIs: `https://meetrao.com/api/google/callback`, `http://localhost:3000/api/google/callback`,
  and the two Convex sign-in callbacks. Calendar API enabled.
- Production Convex `GOOGLE_CALENDAR_ALLOWLIST` holds the owner's account, one host and review@meetrao.com;
  `GOOGLE_CALENDAR_PUBLIC` is unset. After approval, set `GOOGLE_CALENDAR_PUBLIC=true` on prod.

## 1. Scopes requested

| Scope | Sensitivity | Used for |
|---|---|---|
| `https://www.googleapis.com/auth/calendar.events.owned` | sensitive | Create the booking's event (with a Google Meet link) on the host's own primary calendar, move it when the booking is rescheduled, delete it when it is cancelled, and read the guest's accept/decline on that event. |
| `https://www.googleapis.com/auth/calendar.freebusy` | non-sensitive | Read when the host is busy (start/end only) so guests are offered only free times. |
| `https://www.googleapis.com/auth/userinfo.email` | non-sensitive | Show which Google account is connected. |

Calendar API methods the app calls (all on `primary`): `freeBusy.query`, `events.insert`
(`conferenceDataVersion=1`, `sendUpdates=all`), `events.patch` (`sendUpdates=all`), `events.get`
(`fields=attendees(...)`), `events.delete` (`sendUpdates=all`). The app never lists or searches events, never reads
titles, descriptions or attendees of events it did not create, and never touches other calendars.

Why narrower scopes are not enough: `calendar.freebusy` alone cannot create the event or the Meet link.
`calendar.app.created` would put bookings on a separate secondary calendar, so they would not appear on the host's
main calendar or block their own availability, and Google Meet links and guest invitations from the host's own
calendar are the core of the product. `calendar.events.owned` is already the narrowest scope that can create, move
and cancel events on the host's own calendar; the broader `calendar.events` (all calendars, including shared ones)
is no longer requested.

## 2. "How will the scopes be used?" (paste into Data access, max 1000 characters)

> Meetrao is a scheduling app. A host connects Google Calendar, shares a booking link, and guests book a time.
> calendar.events.owned: when a guest books, Meetrao creates one event on the host's own primary calendar with a
> Google Meet link and invites the guest; when the booking is rescheduled it moves that event, when it is cancelled
> it deletes it, and it reads only that event's attendee status so the host learns if the guest declines. It never
> lists, reads or changes any other event. calendar.freebusy: Meetrao asks only for busy start/end times so guests
> are offered free slots; it never sees event titles or details. calendar.app.created would keep bookings off the
> host's main calendar and out of their own availability, and freebusy alone cannot create events or Meet links, so
> events.owned is the narrowest scope that works. The broader calendar.events scope is no longer requested.

## 3. Demo video script

Record with QuickTime (File → New Screen Recording) at 1080p or higher, with the browser address bar visible the
whole time. Upload to YouTube as **Unlisted**. Narrate (or use on-screen captions) as written below. Use a Google
test account that has a normal Google Calendar; a second address of yours works as the guest.

Before recording: the host account must be on `GOOGLE_CALENDAR_ALLOWLIST` (the owner's account and
review@meetrao.com are), have one meeting type with location "Video call", and weekly hours that include tomorrow.

1. **App and OAuth client.** Show `https://meetrao.com`. Say: "This is Meetrao, a scheduling app, at meetrao.com.
   The OAuth client is project meetup-507707, client 'Meetrao'." Briefly show the Google Cloud → Clients page with
   the client ID (the ID must be visible in the video).
2. **Sign in.** Sign in to Meetrao as the host.
3. **Connect.** Go to Settings → Calendar. Point at "What Meetrao uses it for" and read the two lines. Click
   **Connect Google Calendar**.
4. **Consent screen.** Google first shows its "Google hasn't verified this app" screen; keep it in the video
   (Google requires it), click Advanced, then "Go to Meetrao (unsafe)". Then show the consent screen in full: the app name "Meetrao", the account, and each
   permission. Say: "Meetrao asks to see, create, change and delete events on calendars I own, and to see my
   free/busy availability, plus my email address." Hover or expand each permission. Click **Continue/Allow**.
5. **Connected.** Back in Settings, show "Connected as <email>".
6. **freebusy in use.** Open Google Calendar in another tab and create a busy event tomorrow, e.g. 10:00–11:00.
   Open the host's public booking link (meetrao.com/<username>/<meeting>) in a private window, pick tomorrow, and
   show that 10:00 and 10:30 are not offered. Say: "Meetrao only reads busy times, so this slot is hidden."
7. **events.owned: create.** Book tomorrow at 14:00 as the guest (second email address). Show the confirmation
   page with the Google Meet link.
8. **Result in the Google account.** Switch to the host's Google Calendar, open the new event at 14:00. Show the
   title, the Google Meet link and the guest in the attendee list. Show the guest's inbox with Google's invitation.
9. **events.owned: move.** In Meetrao → Bookings, move the booking to 15:00. Show in Google Calendar that the same
   event moved to 15:00.
10. **events.owned: read attendee status.** In the guest's inbox or calendar, decline the invitation. In Meetrao,
    show the booking marked as declined (the RSVP check runs hourly; trigger it beforehand or cut to after it ran,
    and say so).
11. **events.owned: delete.** Cancel the booking in Meetrao. Show in Google Calendar that the event is gone and
    the guest received Google's cancellation.
12. **Disconnect and revoke.** Settings → Calendar → Disconnect. Show "Access is revoked at Google". Open
    myaccount.google.com/connections and show Meetrao is no longer listed.
13. **Privacy.** Show `https://meetrao.com/privacy#p-google` and scroll through "What each permission is for",
    "Who we share Google user data with", "How we protect Google user data", "How long we keep Google user data"
    and "Google Limited Use".

## 4. Test account and instructions for reviewers

- Account: `review@meetrao.com` on https://meetrao.com/login. Password: set by the owner and entered only in the
  Google review form, never in this file. Email confirmation is already done; there is no 2-step, phone or payment
  step.
- The account is on the Google Calendar allow-list, has finished onboarding, and has a meeting type "Intro call"
  (Video call, 30 min) and weekday hours 09:00-17:00 UTC. Booking page: https://meetrao.com/review/intro-call.
  It has no saved video link on purpose: the Intro call becomes bookable once Google Calendar is connected (step 2),
  because each booking then gets its own Google Meet link.
- Until Google approves the scopes, the consent flow shows "Google hasn't verified this app"; choose Advanced, then
  "Go to Meetrao (unsafe)".

Steps for the reviewer:
1. Sign in at https://meetrao.com/login with the test account.
2. Settings → Calendar → **Connect Google Calendar**, and grant access with your own Google test account.
3. Open the booking link shown on the Dashboard in a private window, pick a time, and book with any email address.
4. Check the connected Google Calendar: the event exists with a Google Meet link, and the guest is invited.
5. In Meetrao → Bookings, move the booking, then cancel it; the Google event moves, then disappears.
6. Settings → Calendar → **Disconnect** revokes access.

## 5. Reply to Google's email

Send from the account Google wrote to, as a reply in the same thread, after the video is uploaded and the Data
access page is resubmitted.

> Hello,
>
> Thank you for the review. We have addressed all three items:
>
> 1. Demo video: <YouTube unlisted link>. It shows the OAuth client ID, the full consent screen, and each scope in
>    use with the result in the Google account: free/busy hiding a busy slot, an event with a Google Meet link
>    created on the host's calendar, the same event moved and deleted, the guest's response read back, and the
>    grant revoked on disconnect.
> 2. Narrower scopes: we replaced calendar.events with calendar.events.owned, so Meetrao can only manage events on
>    calendars the user owns. calendar.freebusy is used for availability. calendar.app.created would keep bookings
>    off the user's main calendar, so events.owned is the narrowest scope that works.
> 3. Privacy policy: https://meetrao.com/privacy#p-google now states with whom Google user data is shared
>    (#p-google-share) and how it is protected (#p-google-protect), with retention and Limited Use.
>
> Test credentials and step-by-step instructions are in the submission.
>
> Best regards,
> Meetrao (Space Cherries LLC)
