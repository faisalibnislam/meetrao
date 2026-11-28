import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { redirectUri } from "@/lib/google/oauth";
import { safePath } from "@/lib/safe-path";
import { convexServer } from "@/lib/convex/server";
import { api } from "@/convex/_generated/api";

/**
 * Starts the calendar consent flow. `state` is a one-time value stored in an
 * httpOnly cookie and compared on return, so a forged callback cannot attach
 * someone else's Google account to this session.
 *
 * Convex builds the consent URL and refuses it to anyone the allow-list
 * (GOOGLE_CALENDAR_PUBLIC / GOOGLE_CALENDAR_ALLOWLIST) does not cover, so the
 * check is not this route's to get wrong.
 */
export async function GET(request: NextRequest) {
  const convex = await convexServer();
  const who = await convex.query(api.whoami.identity, {});
  if (!who.authenticated) return NextResponse.redirect(new URL("/login", request.nextUrl.origin));

  const returnTo = safePath(request.nextUrl.searchParams.get("next"), "/settings/calendar");
  const nonce = randomBytes(16).toString("hex");
  const state = `${nonce}:${returnTo}`;

  const r = await convex.action(api.google.beginConnect, { redirectUri: redirectUri(), state });
  if (!r.ok) {
    return NextResponse.redirect(new URL(`${returnTo}?calendar=unavailable`, request.nextUrl.origin));
  }

  const store = await cookies();
  store.set("google_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 600,
  });

  return NextResponse.redirect(r.url);
}
