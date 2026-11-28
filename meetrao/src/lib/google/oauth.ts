import "server-only";

import { siteUrl } from "@/lib/env";

/* ─────────────────────────────────────────────────────────────────────────────
   Google OAuth, calendar access.

   Two separate concerns share one Google Cloud project, and confusing them
   costs a day:

     · "Sign in with Google" is Convex Auth's. Its callback is on the Convex
       deployment's own HTTP origin (…convex.site/api/auth/callback/google),
       not on this app, and it asks only for the basic profile.
     · Calendar access is ours. Its redirect URI is the route below, on the
       site origin (https://meetrao.com/api/google/callback in production,
       http://localhost:3000/api/google/callback locally), and must be
       registered for every origin that offers it. A missing one fails as
       redirect_uri_mismatch and nothing else.

   The consent URL itself, and the scope list, are built inside Convex
   (convex/lib/googleApi.ts CALENDAR_SCOPES, convex/google.ts beginConnect),
   behind the allow-list. Exactly three scopes: calendar.events.owned,
   calendar.freebusy and userinfo.email. What is left here is the redirect URI
   both halves of the flow are registered under.
   ───────────────────────────────────────────────────────────────────────────── */

export function redirectUri(): string {
  return `${siteUrl()}/api/google/callback`;
}
