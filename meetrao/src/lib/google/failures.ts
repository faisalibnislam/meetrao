/* The `?calendar=` reasons the Google callback sends back, in words. Plain
   module (not a client one) so server pages can read the values. */
export const GOOGLE_FAILURES: Record<string, string> = {
  denied: "Google didn't confirm the permission. Try again and allow calendar access.",
  scope: "Calendar access was not granted in full. Reconnect and tick both calendar boxes.",
  state: "That connection attempt expired. Start it again from this page.",
  unavailable: "Google Calendar isn't available on your account yet. Use a calendar feed and your own video link instead.",
  failed: "Google didn't complete the handshake. Try again in a moment.",
};
