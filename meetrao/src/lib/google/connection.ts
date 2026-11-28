import "server-only";

import { convexServer } from "@/lib/convex/server";
import { api } from "@/convex/_generated/api";
import { convexMessage } from "@/lib/convex/error";

/* ─────────────────────────────────────────────────────────────────────────────
   Google Calendar connection state, for the signed-in host.

   The tokens live in Convex and are USED there (convex/google.ts does the
   exchange, the refresh, the revoke and the API calls). Nothing in this file
   ever sees a token: the functions below ask about a connection or end one,
   and neither answer contains a credential.
   ───────────────────────────────────────────────────────────────────────────── */

export type GoogleStatus = {
  /**
   * Whether "Connect Google Calendar" is offered at all: the Convex
   * allow-list (GOOGLE_CALENDAR_PUBLIC / GOOGLE_CALENDAR_ALLOWLIST), or a
   * connection the host already has.
   */
  available: boolean;
  connected: boolean;
  accountEmail: string | null;
  needsReconnect: boolean;
  lastError: string | null;
};

const UNAVAILABLE: GoogleStatus = {
  available: false,
  connected: false,
  accountEmail: null,
  needsReconnect: false,
  lastError: null,
};

/** What Settings, onboarding and the dashboard show. Never a token. */
export async function googleStatus(): Promise<GoogleStatus> {
  try {
    const convex = await convexServer();
    const r = await convex.query(api.google.statusOwn, {});
    if (!r) return UNAVAILABLE;
    return {
      available: r.available,
      connected: r.connected,
      accountEmail: r.email,
      needsReconnect: r.needsReconnect,
      lastError: r.lastError,
    };
  } catch {
    // A connection card that cannot load is not a reason to fail the page;
    // the feed and saved link still show, exactly as without Google.
    return UNAVAILABLE;
  }
}

/** Google is connected and working: it makes the Meet link and the invite. */
export function googleReady(s: Pick<GoogleStatus, "connected" | "needsReconnect">): boolean {
  return s.connected && !s.needsReconnect;
}

export type DisconnectResult = { ok: boolean; error?: string };

/**
 * Revoke with Google, then forget. Both halves happen inside Convex, where the
 * token is: the row is read and deleted in one transaction that hands the
 * token back, and the revoke follows. Reports failure rather than throwing,
 * so Settings can say so instead of claiming a disconnect that did not happen.
 */
export async function disconnectOwn(): Promise<DisconnectResult> {
  try {
    const convex = await convexServer();
    await convex.action(api.google.disconnect, {});
    return { ok: true };
  } catch (cause) {
    return { ok: false, error: convexMessage(cause, "Google Calendar could not be disconnected.") };
  }
}
